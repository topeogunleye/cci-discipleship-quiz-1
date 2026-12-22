//! cohort-server: axum + tokio service for synchronized live discipleship
//! quiz rooms. Auth is delegated to Supabase JWTs (the server reads only the
//! `sub` claim for optional identity; it never stores passwords or issues
//! tokens). Room state lives exclusively inside per-room actor tasks.

pub mod protocol;
pub mod room;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::{mpsc, oneshot, RwLock};

use crate::protocol::{ClientMsg, CreateRoom, JoinMsg, ServerMsg};
use crate::room::{ControlAction, RoomActor, RoomCommand};

/// Max incoming WebSocket text frame in bytes.
pub const MAX_WS_PAYLOAD: usize = 4096;
/// Max create-room REST body in bytes.
pub const MAX_CREATE_BODY: usize = 256 * 1024;
/// Inbound WS messages allowed per second per connection.
const WS_MSG_LIMIT: u32 = 30;
/// Sliding-window limit per IP for WS connects and REST mutations.
const RATE_WINDOW: Duration = Duration::from_secs(10);
const CONNECT_LIMIT: u32 = 30;
const MUTATION_LIMIT: u32 = 30;

#[derive(Clone)]
struct RoomHandle {
    tx: mpsc::UnboundedSender<RoomCommand>,
    host_token: String,
}

#[derive(Default)]
pub struct AppState {
    rooms: RwLock<HashMap<String, RoomHandle>>,
    /// Rate buckets keyed by "<bucket>:<ip>". A plain RwLock around a HashMap
    /// is fine here: no room state is ever inside a shared lock.
    rate: RwLock<HashMap<String, (Instant, u32)>>,
    supabase_url: Option<String>,
    supabase_key: Option<String>,
    connections: AtomicU64,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            supabase_url: std::env::var("SUPABASE_URL").ok(),
            supabase_key: std::env::var("SUPABASE_SERVICE_ROLE_KEY").ok(),
            ..Self::default()
        }
    }

    /// Test constructor with explicit Supabase flush configuration.
    pub fn with_supabase(url: Option<String>, key: Option<String>) -> Self {
        Self { supabase_url: url, supabase_key: key, ..Self::default() }
    }

    async fn allow(&self, ip: &str, bucket: &str, limit: u32) -> bool {
        let key = format!("{bucket}:{ip}");
        let mut map = self.rate.write().await;
        let now = Instant::now();
        let entry = map.entry(key).or_insert((now, 0));
        if now.duration_since(entry.0) > RATE_WINDOW {
            *entry = (now, 0);
        }
        if entry.1 >= limit {
            false
        } else {
            entry.1 += 1;
            true
        }
    }

    async fn create_room(&self, body: CreateRoom) -> Result<(String, String), (StatusCode, String)> {
        let name = body.name.trim();
        if name.is_empty() || name.chars().count() > 80 || name.chars().any(|c| c.is_control()) {
            return Err((StatusCode::BAD_REQUEST, "name must be 1..80 printable chars".into()));
        }
        if body.questions.is_empty() || body.questions.len() > 100 {
            return Err((StatusCode::BAD_REQUEST, "questions must be 1..100".into()));
        }
        let question_ms = body.question_ms.unwrap_or(20_000).clamp(500, 120_000);
        let reveal_ms = body.reveal_ms.unwrap_or(5_000).clamp(250, 60_000);
        for (i, q) in body.questions.iter().enumerate() {
            if q.id.trim().is_empty()
                || q.id.len() > 64
                || q.id.chars().any(|c| c.is_control())
                || q.text.trim().is_empty()
                || q.text.len() > 2000
            {
                return Err((StatusCode::BAD_REQUEST, format!("question {i}: invalid id/text")));
            }
            if !(2..=6).contains(&q.options.len()) {
                return Err((StatusCode::BAD_REQUEST, format!("question {i}: needs 2..=6 options")));
            }
            if q.options.iter().any(|o| o.trim().is_empty() || o.len() > 500) {
                return Err((StatusCode::BAD_REQUEST, format!("question {i}: invalid option")));
            }
            if q.answer_index as usize >= q.options.len() {
                return Err((StatusCode::BAD_REQUEST, format!("question {i}: answer_index out of range")));
            }
            if q.reference
                .as_ref()
                .map(|r| r.len() > 200 || r.chars().any(|c| c.is_control()))
                .unwrap_or(false)
            {
                return Err((StatusCode::BAD_REQUEST, format!("question {i}: reference too long")));
            }
        }
        let mut rooms = self.rooms.write().await;
        let code = loop {
            let c = new_join_code();
            if !rooms.contains_key(&c) {
                break c;
            }
        };
        let host_token = new_session_id();
        let actor = RoomActor::new(code.clone(), name.to_string(), question_ms, reveal_ms, body.questions);
        rooms.insert(code.clone(), RoomHandle { tx: actor.spawn(), host_token: host_token.clone() });
        Ok((code, host_token))
    }
}

/// Unambiguous 6-char join code (no 0/O/1/I/L).
pub fn new_join_code() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let mut bytes = [0u8; 6];
    if std::fs::File::open("/dev/urandom")
        .and_then(|mut f| {
            use std::io::Read;
            f.read_exact(&mut bytes)
        })
        .is_ok()
    {
        String::from_utf8(bytes.iter().map(|b| ALPHABET[(*b as usize) % ALPHABET.len()]).collect()).unwrap()
    } else {
        // Fallback: hash a uuid (fine for a non-security-critical join code).
        let u = uuid::Uuid::new_v4();
        u.as_bytes()
            .iter()
            .take(6)
            .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
            .collect()
    }
}

pub fn new_session_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn err(code: &str, message: impl Into<String>) -> ServerMsg {
    ServerMsg::Error { code: code.to_string(), message: message.into() }
}

fn err_text(code: &str, message: impl Into<String>) -> String {
    serde_json::to_string(&err(code, message)).expect("serialize ServerMsg")
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn parse_client_msg(text: &str) -> Option<ClientMsg> {
    let value: Value = serde_json::from_str(text).ok()?;
    let key_count = value.as_object()?.len();
    let msg: ClientMsg = serde_json::from_value(value).ok()?;
    let expected_keys = match msg {
        ClientMsg::Answer { .. } => 3,
        _ => 1,
    };
    (key_count == expected_keys).then_some(msg)
}

fn valid_session_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Read `sub` and `exp` from a Supabase-style JWT payload without verifying
/// the signature — verification is delegated to Supabase (edge/RPS). The
/// server only uses identity for optional attribution.
fn jwt_subject(token: Option<&str>) -> Option<String> {
    let mut parts = token?.split('.');
    let _header = parts.next()?;
    let payload_b64 = parts.next()?;
    let _sig = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    let decoded = base64_url_decode(payload_b64)?;
    let v: Value = serde_json::from_slice(&decoded).ok()?;
    let exp = v.get("exp").and_then(|e| e.as_i64()).unwrap_or(i64::MAX);
    if exp <= now_ms() / 1000 {
        return None; // expired
    }
    v.get("sub").and_then(|s| s.as_str()).map(|s| s.to_string())
}

fn base64_url_decode(input: &str) -> Option<Vec<u8>> {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    if input.len() % 4 == 1 {
        return None;
    }
    let mut s = input.replace('-', "+").replace('_', "/");
    while s.len() % 4 != 0 {
        s.push('=');
    }
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let chunks = s.as_bytes().chunks_exact(4);
    let last_idx = chunks.len().saturating_sub(1);
    for (idx, chunk) in chunks.enumerate() {
        let mut vals = [0u8; 4];
        let mut pad = 0;
        for (i, &b) in chunk.iter().enumerate() {
            if b == b'=' {
                if idx != last_idx || i < 2 {
                    return None;
                }
                pad += 1;
            } else {
                if pad > 0 {
                    return None;
                }
                vals[i] = TABLE.iter().position(|&t| t == b)? as u8;
            }
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if pad < 2 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if pad < 1 {
            out.push((vals[2] << 6) | vals[3]);
        }
    }
    Some(out)
}

fn client_ip(headers: &axum::http::HeaderMap, fallback: u64) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| format!("local-{fallback}"))
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({"status": "ok", "version": env!("CARGO_PKG_VERSION")}))
}

async fn create_room_route(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
    body: axum::body::Bytes,
) -> Result<Response, (StatusCode, String)> {
    let ip = client_ip(&headers, state.connections.fetch_add(1, Ordering::Relaxed));
    if !state.allow(&ip, "create", MUTATION_LIMIT).await {
        return Err((StatusCode::TOO_MANY_REQUESTS, "rate_limited".into()));
    }
    if body.len() > MAX_CREATE_BODY {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "payload_too_large".into()));
    }
    let parsed: CreateRoom =
        serde_json::from_slice(&body).map_err(|e| (StatusCode::BAD_REQUEST, format!("invalid_json: {e}")))?;
    let (code, host_token) = state.create_room(parsed).await?;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({
            "code": code,
            "host_token": host_token,
            "ws_path": format!("/ws/rooms/{code}"),
        })),
    )
        .into_response())
}

async fn ws_route(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    Path(code): Path<String>,
    headers: axum::http::HeaderMap,
) -> Response {
    let ip = client_ip(&headers, state.connections.fetch_add(1, Ordering::Relaxed));
    let exists = code.len() == 6 && state.rooms.read().await.contains_key(&code);
    if !exists {
        return (StatusCode::NOT_FOUND, "room_not_found").into_response();
    }
    if !state.allow(&ip, "ws", CONNECT_LIMIT).await {
        return (StatusCode::TOO_MANY_REQUESTS, "rate_limited").into_response();
    }
    ws.max_message_size(MAX_WS_PAYLOAD * 4)
        .max_frame_size(MAX_WS_PAYLOAD * 4)
        .on_upgrade(move |socket| handle_socket(socket, state, code))
}

/// Sliding 1-second window rate limiter for inbound WS messages.
struct WsRateLimiter {
    window_start: Instant,
    count: u32,
}

impl WsRateLimiter {
    fn new() -> Self {
        Self { window_start: Instant::now(), count: 0 }
    }
    fn allow(&mut self) -> bool {
        let now = Instant::now();
        if now.duration_since(self.window_start) >= Duration::from_secs(1) {
            self.window_start = now;
            self.count = 0;
        }
        if self.count >= WS_MSG_LIMIT {
            false
        } else {
            self.count += 1;
            true
        }
    }
}

async fn handle_socket(mut socket: WebSocket, state: Arc<AppState>, code: String) {
    // Handshake: first text frame must be a JoinMsg within 10 s.
    let handshake_deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let first = loop {
        match tokio::time::timeout_at(handshake_deadline, socket.next()).await {
            Ok(Some(Ok(Message::Text(t)))) => break t,
            Ok(Some(Ok(Message::Ping(p)))) => {
                if socket.send(Message::Pong(p)).await.is_err() {
                    return;
                }
            }
            Ok(Some(Ok(Message::Binary(_)))) => {
                let _ = socket
                    .send(Message::Text(err_text("unsupported_frame", "binary frames are not supported")))
                    .await;
                let _ = socket.close().await;
                return;
            }
            _ => {
                let _ = socket.close().await;
                return;
            }
        }
    };
    if first.len() > MAX_WS_PAYLOAD {
        let _ = socket.send(Message::Text(err_text("payload_too_large", "frame exceeds 4096 bytes"))).await;
        let _ = socket.close().await;
        return;
    }
    let join: JoinMsg = match serde_json::from_str(&first) {
        Ok(j) => j,
        Err(_) => {
            let _ = socket.send(Message::Text(err_text("invalid_json", "expected a join message"))).await;
            let _ = socket.close().await;
            return;
        }
    };
    let display_name = join.display_name.trim();
    if display_name.is_empty()
        || display_name.chars().count() > 40
        || display_name.chars().any(|c| c.is_control())
    {
        let _ = socket.send(Message::Text(err_text("invalid_name", "display_name must be 1..40 printable chars"))).await;
        let _ = socket.close().await;
        return;
    }
    if let Some(ref sid) = join.session_id {
        if !valid_session_id(sid) {
            let _ = socket.send(Message::Text(err_text("join_rejected", "invalid_session_id"))).await;
            let _ = socket.close().await;
            return;
        }
    }
    let _subject = jwt_subject(join.token.as_deref());

    let handle = state.rooms.read().await.get(&code).cloned();
    let Some(handle) = handle else {
        let _ = socket.close().await;
        return;
    };

    // Reject a host-token join that doesn't match the room's host token.
    let is_host = match join.host_token.as_deref() {
        Some(t) if constant_time_eq(t.as_bytes(), handle.host_token.as_bytes()) => true,
        Some(_) => {
            let _ = socket.send(Message::Text(err_text("bad_host_token", "host token mismatch"))).await;
            let _ = socket.close().await;
            return;
        }
        None => false,
    };

    // --- Step 2: register with the room actor -------------------------------
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ServerMsg>();
    let (attach_tx, attach_rx) = oneshot::channel();
    if handle.tx.send(RoomCommand::Attach {
        session_id: join.session_id.clone(),
        display_name: display_name.to_string(),
        is_host,
        tx: out_tx.clone(),
        reply: attach_tx,
    })
    .is_err()
    {
        let _ = socket.close().await;
        return;
    }
    let attach = match attach_rx.await {
        Ok(Ok(ok)) => ok,
        Ok(Err(e)) => {
            let _ = socket.send(Message::Text(err_text("join_rejected", e))).await;
            let _ = socket.close().await;
            return;
        }
        Err(_) => {
            let _ = socket.close().await;
            return;
        }
    };
    let session_id = attach.session_id;
    let conn_id = attach.conn_id;

    if socket.send(Message::Text(serde_json::to_string(&ServerMsg::Joined {
        session_id: session_id.clone(),
        you: attach.you,
        reconnected: attach.reconnected,
    }).expect("serialize"))).await.is_err() {
        let _ = handle.tx.send(RoomCommand::Disconnect { session_id, conn_id });
        return;
    }
    // Snapshot restores exact phase, timer offset, and score on reconnect.
    let _ = handle.tx.send(RoomCommand::Snapshot { session_id: session_id.clone() });

    // Main loop: pump actor → socket, and socket → actor with rate limiting
    // and strict payload validation.
    let mut limiter = WsRateLimiter::new();
    loop {
        tokio::select! {
            out = out_rx.recv() => {
                match out {
                    Some(msg) => {
                        let text = match serde_json::to_string(&msg) {
                            Ok(t) => t,
                            Err(_) => continue,
                        };
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    None => break, // actor dropped: room ended
                }
            }
            inbound = socket.next() => {
                match inbound {
                    Some(Ok(Message::Text(text))) => {
                        if text.len() > MAX_WS_PAYLOAD {
                            let _ = socket.send(Message::Text(err_text("payload_too_large", "frame exceeds 4096 bytes"))).await;
                            continue;
                        }
                        if !limiter.allow() {
                            let _ = socket.send(Message::Text(err_text("rate_limited", "slow down"))).await;
                            continue;
                        }
                        match parse_client_msg(&text) {
                            Some(ClientMsg::Ping) => {
                                let _ = socket.send(Message::Text(serde_json::to_string(&ServerMsg::Pong).unwrap())).await;
                            }
                            Some(ClientMsg::Leave) => break,
                            Some(ClientMsg::Answer { question_index, choice }) => {
                                let (tx, rx) = oneshot::channel();
                                let _ = handle.tx.send(RoomCommand::Answer {
                                    session_id: session_id.clone(),
                                    question_index,
                                    choice,
                                    reply: tx,
                                });
                                if let Ok(Err(e)) = rx.await {
                                    let _ = socket.send(Message::Text(err_text("answer_rejected", e))).await;
                                }
                            }
                            Some(client) => {
                                let Some(action) = control_action_of(&client) else { continue };
                                let (tx, rx) = oneshot::channel();
                                let _ = handle.tx.send(RoomCommand::Control {
                                    session_id: session_id.clone(),
                                    action,
                                    reply: tx,
                                });
                                if let Ok(Err(e)) = rx.await {
                                    let _ = socket.send(Message::Text(err_text("control_rejected", e))).await;
                                }
                            }
                            None => {
                                let _ = socket.send(Message::Text(err_text("invalid_json", "unrecognized message"))).await;
                            }
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if limiter.allow() {
                            let _ = socket.send(Message::Pong(payload)).await;
                        }
                    }
                    Some(Ok(Message::Binary(_))) => {
                        if limiter.allow() {
                            let _ = socket
                                .send(Message::Text(err_text("unsupported_frame", "binary frames are not supported")))
                                .await;
                        }
                    }
                    Some(Ok(Message::Pong(_))) => {}
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                }
            }
        }
    }
    let _ = handle.tx.send(RoomCommand::Disconnect { session_id, conn_id });
    let _ = socket.close().await;
}

fn control_action_of(msg: &ClientMsg) -> Option<ControlAction> {
    match msg {
        ClientMsg::HostStart => Some(ControlAction::Start),
        ClientMsg::HostNext => Some(ControlAction::Next),
        ClientMsg::HostPause => Some(ControlAction::Pause),
        ClientMsg::HostResume => Some(ControlAction::Resume),
        ClientMsg::HostAbort => Some(ControlAction::Abort),
        _ => None,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FlushBody {
    /// Optional Supabase table to upsert into; the server forwards the
    /// finalized summary as JSON. When unset (or Supabase isn't configured)
    /// the flush is accepted and returned without forwarding, so local
    /// deployments and tests work offline.
    cohort_id: Option<String>,
}

#[derive(serde::Serialize)]
struct FlushResponse {
    accepted: bool,
    code: String,
    players: usize,
    questions: usize,
    forwarded: bool,
}

/// Flush a finalized room's session summary. The room actor is the only
/// source of truth; the endpoint refuses to flush anything but an Ended room.
async fn flush_route(
    State(state): State<Arc<AppState>>,
    Path(code): Path<String>,
    headers: axum::http::HeaderMap,
    body: Option<Json<FlushBody>>,
) -> Result<Response, (StatusCode, String)> {
    let ip = client_ip(&headers, state.connections.fetch_add(1, Ordering::Relaxed));
    if !state.allow(&ip, "flush", MUTATION_LIMIT).await {
        return Err((StatusCode::TOO_MANY_REQUESTS, "rate_limited".into()));
    }
    let handle = state.rooms.read().await.get(&code).cloned();
    let Some(handle) = handle else {
        return Err((StatusCode::NOT_FOUND, "room_not_found".into()));
    };
    let (tx, rx) = oneshot::channel();
    handle
        .tx
        .send(RoomCommand::Summary { reply: tx })
        .map_err(|_| (StatusCode::GONE, "room_gone".to_string()))?;
    let summary = rx
        .await
        .map_err(|_| (StatusCode::GONE, "room_gone".to_string()))?
        .ok_or_else(|| (StatusCode::CONFLICT, "room_not_finalized".to_string()))?;
    let mut forwarded = false;
    if let (Some(url), Some(key)) = (&state.supabase_url, &state.supabase_key) {
        let cohort_id = body.and_then(|Json(b)| b.cohort_id).unwrap_or_else(|| summary.code.clone());
        let payload = serde_json::json!({
            "cohort_id": cohort_id,
            "code": summary.code,
            "room_name": summary.room_name,
            "started_at_ms": summary.started_at_ms,
            "ended_at_ms": summary.ended_at_ms,
            "question_count": summary.question_count,
            "players": summary.players,
            "questions": summary.questions,
        });
        let client = reqwest::Client::new();
        match client
            .post(format!("{url}/rest/v1/cohort_session_summaries"))
            .header("apikey", key)
            .header("authorization", format!("Bearer {key}"))
            .header("prefer", "resolution=merge-duplicates")
            .json(&payload)
            .timeout(Duration::from_secs(10))
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => forwarded = true,
            Ok(resp) => {
                return Err((
                    StatusCode::BAD_GATEWAY,
                    format!("supabase_flush_failed: {}", resp.status()),
                ));
            }
            Err(e) => {
                return Err((StatusCode::BAD_GATEWAY, format!("supabase_unreachable: {e}")));
            }
        }
    }
    Ok(Json(FlushResponse {
        accepted: true,
        code: summary.code.clone(),
        players: summary.players.len(),
        questions: summary.questions.len(),
        forwarded,
    })
    .into_response())
}

pub fn app(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/api/rooms", post(create_room_route))
        .route("/ws/rooms/:code", get(ws_route))
        .route("/api/rooms/:code/flush", post(flush_route))
        .layer(tower_http::cors::CorsLayer::permissive())
        .with_state(state)
}

pub async fn serve(addr: SocketAddr) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("cohort-server listening on {addr}");
    axum::serve(listener, app(Arc::new(AppState::new())))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
}
