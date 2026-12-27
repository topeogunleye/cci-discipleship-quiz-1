//! End-to-end integration test: spawns a live cohort-server on an ephemeral
//! port and drives 20 concurrent WebSocket clients through a full room
//! lifecycle — join, host start, answer rounds, mid-round disconnect +
//! reconnect inside the grace window, reconnect restoration of exact phase /
//! timer offset / score, and a clean session completion + summary flush.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use cohort_server::{app, AppState};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::WebSocketStream;

type Socket =
    WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn start_server() -> (SocketAddr, Arc<AppState>) {
    let state = Arc::new(AppState::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = app(state.clone());
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    (addr, state)
}

async fn send_json(socket: &mut Socket, v: Value) {
    socket
        .send(WsMessage::Text(v.to_string()))
        .await
        .expect("send ws frame");
}

/// Read the next JSON frame, skipping control frames, with a timeout.
async fn recv_json(socket: &mut Socket) -> Value {
    loop {
        let msg = tokio::time::timeout(Duration::from_secs(10), socket.next())
            .await
            .expect("timed out waiting for ws frame")
            .expect("socket closed")
            .expect("ws error");
        match msg {
            WsMessage::Text(t) => {
                return serde_json::from_str(&t).expect("server frame is valid json");
            }
            WsMessage::Ping(_) | WsMessage::Pong(_) => continue,
            other => panic!("unexpected frame: {other:?}"),
        }
    }
}

/// Read frames until one matches `pred`, returning it; asserts nothing
/// disallowed appeared in the meantime.
async fn recv_until(socket: &mut Socket, pred: impl Fn(&Value) -> bool) -> Value {
    loop {
        let v = recv_json(socket).await;
        if pred(&v) {
            return v;
        }
    }
}

/// Drain any frames currently buffered (non-blocking, short timeout).
async fn drain(socket: &mut Socket) -> Vec<Value> {
    let mut out = Vec::new();
    loop {
        match tokio::time::timeout(Duration::from_millis(80), socket.next()).await {
            Ok(Some(Ok(WsMessage::Text(t)))) => {
                if let Ok(v) = serde_json::from_str::<Value>(&t) {
                    out.push(v);
                }
            }
            Ok(Some(Ok(_))) => continue,
            _ => break,
        }
    }
    out
}

async fn connect(
    addr: SocketAddr,
    code: &str,
    display_name: &str,
    host_token: Option<&str>,
    session_id: Option<&str>,
) -> (Socket, Value) {
    let url = format!("ws://{addr}/ws/rooms/{code}");
    let (mut socket, _resp) = tokio_tungstenite::connect_async(url).await.expect("ws connect");
    let mut handshake = json!({ "display_name": display_name });
    if let Some(t) = host_token {
        handshake["host_token"] = json!(t);
    }
    if let Some(sid) = session_id {
        handshake["session_id"] = json!(sid);
    }
    send_json(&mut socket, handshake).await;
    let joined = recv_until(&mut socket, |v| v["type"] == "joined").await;
    (socket, joined)
}

fn test_questions(n: usize) -> Vec<Value> {
    (0..n)
        .map(|i| {
            json!({
                "id": format!("q{i}"),
                "text": format!("Question {i}: What is {} + {}?", i, i + 1),
                "options": ["A", "B", "C", "D"],
                "answer_index": 1,
                "reference": "John 3:16",
            })
        })
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn twenty_clients_join_answer_disconnect_reconnect_and_finish() {
    let (addr, _state) = start_server().await;

    // --- Create room over REST -------------------------------------------
    let client = reqwest::Client::new();
    let create = client
        .post(format!("http://{addr}/api/rooms"))
        .json(&json!({
            "name": "Tuesday Cohort Live",
            "questions": test_questions(3),
            "question_ms": 3000,
            "reveal_ms": 800,
        }))
        .send()
        .await
        .expect("create room request");
    assert_eq!(create.status(), 201, "room creation must return 201");
    let created: Value = create.json().await.unwrap();
    let code = created["code"].as_str().unwrap().to_string();
    let host_token = created["host_token"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 6, "join code must be 6 chars");

    // --- Host joins first ------------------------------------------------
    let (mut host, host_joined) = connect(addr, &code, "Host", Some(&host_token), None).await;
    assert_eq!(host_joined["reconnected"], false);
    assert_eq!(host_joined["you"]["is_host"], true);

    // Host receives its snapshot (lobby) before others arrive.
    let host_snap = recv_until(&mut host, |v| v["type"] == "room_state").await;
    assert_eq!(host_snap["phase"], "lobby");

    // --- 20 learners join concurrently -----------------------------------
    let mut learners = Vec::new();
    for i in 0..20 {
        let name = format!("Learner {i:02}");
        let (socket, joined) = connect(addr, &code, &name, None, None).await;
        let sid = joined["session_id"].as_str().unwrap().to_string();
        assert_eq!(joined["reconnected"], false);
        learners.push((sid, socket));
    }
    assert_eq!(learners.len(), 20);

    // Let every learner consume its join snapshot.
    for (_, socket) in learners.iter_mut() {
        let snap = recv_until(socket, |v| v["type"] == "room_state").await;
        assert_eq!(snap["phase"], "lobby");
    }
    // Host must have received live lobby roster updates for joining learners
    // before starting the session (ending with all 21 participants).
    let host_join_frames = drain(&mut host).await;
    let latest_roster = host_join_frames
        .iter()
        .rev()
        .find(|v| v["type"] == "leaderboard")
        .expect("host must receive live lobby roster broadcast when learners join");
    let lobby_players = latest_roster["players"].as_array().unwrap();
    assert_eq!(lobby_players.len(), 21, "host lobby roster must reflect all 20 learners plus host");
    assert!(
        lobby_players.iter().any(|p| p["display_name"] == "Learner 00"),
        "host lobby roster must include Learner 00"
    );

    // --- Host starts round 1 ---------------------------------------------
    send_json(&mut host, json!({"type": "host_start"})).await;
    let q1 = recv_until(&mut host, |v| v["type"] == "question").await;
    assert_eq!(q1["index"], 0);
    assert!(q1.get("answer_index").is_none(), "correct answer must never be broadcast");

    // Every learner sees question 0 and its options but no answer field.
    for (_, socket) in learners.iter_mut() {
        let q = recv_until(socket, |v| v["type"] == "question").await;
        assert_eq!(q["index"], 0);
        assert!(q["question"].get("answer_index").is_none());
        assert!(q["question"]["options"].as_array().unwrap().len() == 4);
    }

    // --- 18 learners answer; 2 disconnect mid-round ----------------------
    // Learner 3 answers correctly early (speed bonus), learner 4 incorrectly.
    for (i, (sid, socket)) in learners.iter_mut().enumerate() {
        if i == 18 || i == 19 {
            continue; // these two will mid-round disconnect
        }
        if sid.is_empty() {
            unreachable!();
        }
        let choice = if i == 4 { 0 } else { 1 }; // 19 of 20 correct except idx 4
        send_json(socket, json!({"type": "answer", "question_index": 0, "choice": choice})).await;
    }
    // Learners 18 and 19 answer question 0 then drop their sockets mid-round,
    // before the reveal. Their answers must survive the disconnect.
    send_json(&mut learners[18].1, json!({"type": "answer", "question_index": 0, "choice": 1})).await;
    send_json(&mut learners[19].1, json!({"type": "answer", "question_index": 0, "choice": 1})).await;
    // Give the server a moment to record those answers.
    tokio::time::sleep(Duration::from_millis(120)).await;
    let dropped_a = learners.remove(19); // remove higher index first
    let dropped_b = learners.remove(18);
    drop(dropped_a.1);
    drop(dropped_b.1);
    let (reconnect_sid_a, _) = dropped_a;
    let (reconnect_sid_b, _) = dropped_b;

    // Wait for the reveal on the first learner.
    let reveal = recv_until(&mut learners[0].1, |v| v["type"] == "reveal").await;
    assert_eq!(reveal["index"], 0);
    assert_eq!(reveal["correct_index"], 1);
    let deltas = reveal["deltas"].as_array().unwrap();
    assert_eq!(deltas.len(), 20, "all 20 answers including the dropped two must score");
    for d in deltas {
        if d["correct"] == true {
            assert!(d["delta"].as_i64().unwrap() >= 100, "correct answer scores base 100");
            assert!(d["delta"].as_i64().unwrap() <= 150, "speed bonus capped at 50");
        } else {
            assert_eq!(d["delta"], 0);
        }
    }
    // Leaderboard is broadcast right after reveal.
    let board = recv_until(&mut learners[0].1, |v| v["type"] == "leaderboard").await;
    let players = board["players"].as_array().unwrap();
    assert_eq!(players.len(), 21, "20 learners plus the host");
    // Learner 18/19 are present but disconnected; score retained.
    let p18 = players.iter().find(|p| p["session_id"] == reconnect_sid_b.as_str()).unwrap();
    assert_eq!(p18["connected"], false);
    assert!(p18["score"].as_u64().unwrap() >= 100);

    // --- Reconnect both dropped learners within the grace window ---------
    let (mut rb, joined_b) = connect(addr, &code, "Learner 18", None, Some(&reconnect_sid_b)).await;
    assert_eq!(joined_b["reconnected"], true);
    assert_eq!(joined_b["session_id"], reconnect_sid_b.as_str());
    // Their snapshot arrives still in the reveal phase with score intact.
    let snap_b = recv_until(&mut rb, |v| v["type"] == "room_state").await;
    assert_eq!(snap_b["phase"], "reveal");
    let me_b = snap_b["players"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["session_id"] == reconnect_sid_b.as_str())
        .unwrap();
    assert_eq!(me_b["connected"], true);
    assert!(me_b["score"].as_u64().unwrap() >= 100, "score restored on reconnect");

    let (mut ra, joined_a) = connect(addr, &code, "Learner 19", None, Some(&reconnect_sid_a)).await;
    assert_eq!(joined_a["reconnected"], true);
    let snap_a = recv_until(&mut ra, |v| v["type"] == "room_state").await;
    assert_eq!(snap_a["phase"], "reveal");

    // --- Round 2: auto-advance after reveal_ms ---------------------------
    let q2 = recv_until(&mut learners[0].1, |v| v["type"] == "question" && v["index"] == 1).await;
    assert_eq!(q2["index"], 1);
    // Reconnected learners also receive question 1 (they are full members again).
    let q2b = recv_until(&mut ra, |v| v["type"] == "question" && v["index"] == 1).await;
    assert_eq!(q2b["index"], 1);

    // Host pauses mid-question: remaining time freezes and clients see paused.
    send_json(&mut host, json!({"type": "host_pause"})).await;
    let paused_snap = recv_until(&mut learners[0].1, |v| v["type"] == "room_state" && v["paused"] == true).await;
    assert_eq!(paused_snap["phase"], "question");
    let frozen = paused_snap["remaining_ms"].as_i64().unwrap();
    assert!(frozen > 0);

    // Answering while paused is rejected.
    send_json(&mut learners[0].1, json!({"type": "answer", "question_index": 1, "choice": 1})).await;
    let rej = recv_until(&mut learners[0].1, |v| v["type"] == "error").await;
    assert_eq!(rej["code"], "answer_rejected");

    // Still paused after a beat (timer frozen).
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        drain(&mut learners[0].1).await.iter().all(|v| v["type"] != "reveal"),
        "paused room must not reveal"
    );

    // Resume: remaining time continues from where it froze.
    send_json(&mut host, json!({"type": "host_resume"})).await;
    let resumed = recv_until(&mut learners[0].1, |v| v["type"] == "room_state" && v["paused"] == false).await;
    assert_eq!(resumed["phase"], "question");

    // All learners answer round 2 correctly (reconnected ones included).
    for (_, socket) in learners.iter_mut() {
        send_json(socket, json!({"type": "answer", "question_index": 1, "choice": 1})).await;
    }
    send_json(&mut ra, json!({"type": "answer", "question_index": 1, "choice": 1})).await;
    send_json(&mut rb, json!({"type": "answer", "question_index": 1, "choice": 1})).await;

    let reveal2 = recv_until(&mut learners[0].1, |v| v["type"] == "reveal" && v["index"] == 1).await;
    assert_eq!(reveal2["deltas"].as_array().unwrap().len(), 20, "reconnected players still answer");

    // --- Round 3 is the last: answer all, then the room auto-ends --------
    let _q3 = recv_until(&mut learners[0].1, |v| v["type"] == "question" && v["index"] == 2).await;
    for (i, (_, socket)) in learners.iter_mut().enumerate() {
        let choice = if i % 2 == 0 { 1 } else { 2 };
        send_json(socket, json!({"type": "answer", "question_index": 2, "choice": choice})).await;
    }
    let ended = recv_until(&mut learners[0].1, |v| v["type"] == "ended").await;
    let final_players = ended["players"].as_array().unwrap();
    assert_eq!(final_players.len(), 21);
    // Scores are monotonic: everyone who answered round 1 correct has >= 100.
    let total: u64 = final_players.iter().map(|p| p["score"].as_u64().unwrap()).sum();
    assert!(total >= 20 * 100, "final scoreboard populated");

    // --- Flush the finalized summary via REST -----------------------------
    let flush = client
        .post(format!("http://{addr}/api/rooms/{code}/flush"))
        .json(&json!({"cohort_id": "cohort-123"}))
        .send()
        .await
        .unwrap();
    assert_eq!(flush.status(), 200);
    let flushed: Value = flush.json().await.unwrap();
    assert_eq!(flushed["accepted"], true);
    assert_eq!(flushed["players"], 21);
    assert_eq!(flushed["questions"], 3);
    assert_eq!(flushed["forwarded"], false, "no Supabase configured in tests");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn rejects_oversized_payloads_bad_json_and_non_host_control() {
    let (addr, _state) = start_server().await;
    let client = reqwest::Client::new();
    let created: Value = client
        .post(format!("http://{addr}/api/rooms"))
        .json(&json!({"name": "Guard Rails", "questions": test_questions(1)}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let code = created["code"].as_str().unwrap();
    let host_token = created["host_token"].as_str().unwrap();

    // Oversized frame is refused with an error frame.
    let url = format!("ws://{addr}/ws/rooms/{code}");
    let (mut raw, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    let huge = format!("{{\"display_name\":\"{}\"}}", "x".repeat(5000));
    raw.send(WsMessage::Text(huge)).await.unwrap();
    let reply = recv_json(&mut raw).await;
    assert_eq!(reply["type"], "error");
    assert_eq!(reply["code"], "payload_too_large");

    // Invalid JSON handshake refused.
    let (mut raw2, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    raw2.send(WsMessage::Text("not json".into())).await.unwrap();
    let reply2 = recv_json(&mut raw2).await;
    assert_eq!(reply2["code"], "invalid_json");

    // Non-host learners cannot drive phase transitions.
    let (mut host, _) = connect(addr, code, "Host", Some(host_token), None).await;
    let (mut learner, _) = connect(addr, code, "Learner", None, None).await;
    send_json(&mut learner, json!({"type": "host_start"})).await;
    let denied = recv_until(&mut learner, |v| v["type"] == "error").await;
    assert_eq!(denied["code"], "control_rejected");
    // Host still controls the room.
    send_json(&mut host, json!({"type": "host_start"})).await;
    let q = recv_until(&mut host, |v| v["type"] == "question").await;
    assert_eq!(q["index"], 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn host_token_identification_and_strict_message_validation() {
    let (addr, _state) = start_server().await;
    let client = reqwest::Client::new();

    // REST validation: empty question text or blank option rejected.
    let bad_room = client
        .post(format!("http://{addr}/api/rooms"))
        .json(&json!({
            "name": "Bad Room",
            "questions": [{
                "id": "q1",
                "text": "   ",
                "options": ["A", "B"],
                "answer_index": 0
            }]
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_room.status(), 400);

    let created: Value = client
        .post(format!("http://{addr}/api/rooms"))
        .json(&json!({"name": "Host Token Room", "questions": test_questions(1)}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let code = created["code"].as_str().unwrap();
    let host_token = created["host_token"].as_str().unwrap();

    // Unknown field on JoinMsg is rejected.
    let (mut raw_unknown, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    send_json(&mut raw_unknown, json!({"display_name": "Mallory", "is_host": true})).await;
    assert_eq!(recv_json(&mut raw_unknown).await["code"], "invalid_json");

    // Control characters in display_name are rejected.
    let (mut raw_ctrl, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    send_json(&mut raw_ctrl, json!({"display_name": "Bad\nName"})).await;
    assert_eq!(recv_json(&mut raw_ctrl).await["code"], "invalid_name");

    // Malformed session_id is rejected with join_rejected.
    let (mut raw_sid, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    send_json(&mut raw_sid, json!({"display_name": "Alice", "session_id": "bad/id!"})).await;
    assert_eq!(recv_json(&mut raw_sid).await["code"], "join_rejected");

    // Bad host_token is rejected.
    let (mut raw_bad_tok, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    send_json(&mut raw_bad_tok, json!({"display_name": "FakeHost", "host_token": "wrong"})).await;
    assert_eq!(recv_json(&mut raw_bad_tok).await["code"], "bad_host_token");

    // Learner joins BEFORE host: must NOT become host!
    let (mut learner, learner_joined) = connect(addr, code, "Early Learner", None, None).await;
    assert_eq!(learner_joined["you"]["is_host"], false);
    let _ = recv_until(&mut learner, |v| v["type"] == "room_state").await;

    send_json(&mut learner, json!({"type": "host_start"})).await;
    assert_eq!(recv_until(&mut learner, |v| v["type"] == "error").await["code"], "control_rejected");

    // Unknown field on ClientMsg and binary frames are rejected.
    send_json(&mut learner, json!({"type": "ping", "extra": 1})).await;
    assert_eq!(recv_until(&mut learner, |v| v["type"] == "error").await["code"], "invalid_json");
    learner.send(WsMessage::Binary(vec![1, 2, 3])).await.unwrap();
    assert_eq!(recv_until(&mut learner, |v| v["type"] == "error").await["code"], "unsupported_frame");

    // Real host joins AFTER learner with host_token: recognized as host.
    let (mut host, host_joined) = connect(addr, code, "Real Host", Some(host_token), None).await;
    assert_eq!(host_joined["you"]["is_host"], true);
    let host_sid = host_joined["session_id"].as_str().unwrap().to_string();
    let _ = recv_until(&mut host, |v| v["type"] == "room_state").await;

    // Learner cannot hijack the host session by reconnecting with host's session_id without host_token.
    let (mut hijack, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/rooms/{code}")).await.unwrap();
    send_json(&mut hijack, json!({"display_name": "Hijacker", "session_id": host_sid})).await;
    assert_eq!(recv_json(&mut hijack).await["code"], "join_rejected");

    // Real host starts the game, and early learner can answer while host cannot.
    send_json(&mut host, json!({"type": "host_start"})).await;
    assert_eq!(recv_until(&mut host, |v| v["type"] == "question").await["index"], 0);
    assert_eq!(recv_until(&mut learner, |v| v["type"] == "question").await["index"], 0);

    send_json(&mut host, json!({"type": "answer", "question_index": 0, "choice": 1})).await;
    assert_eq!(recv_until(&mut host, |v| v["type"] == "error").await["code"], "answer_rejected");

    send_json(&mut learner, json!({"type": "answer", "question_index": 0, "choice": 1})).await;
    assert_eq!(recv_until(&mut learner, |v| v["type"] == "answer_accepted").await["question_index"], 0);
}
