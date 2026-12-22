//! cohort-server: axum + tokio service for cohort membership and leaderboards.
//! Auth is delegated to Supabase JWTs (the same identity system the v1 app
//! uses); this service never stores passwords or issues its own tokens.
//! Progress sync itself stays on Supabase `sync_user_progress` — the server
//! only reads aggregate, opt-in cohort stats.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Member {
    pub user_id: String,
    pub display_name: String,
    pub cards_known: u32,
    pub streak_days: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cohort {
    pub id: String,
    pub name: String,
    pub members: Vec<Member>,
}

#[derive(Debug, Default)]
pub struct AppState {
    cohorts: RwLock<HashMap<String, Cohort>>,
}

#[derive(Deserialize)]
pub struct CreateCohort {
    pub name: String,
}

#[derive(Deserialize)]
pub struct UpsertMember {
    pub user_id: String,
    pub display_name: String,
    pub cards_known: u32,
    pub streak_days: u32,
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    version: &'static str,
}

async fn health() -> Json<Health> {
    Json(Health { status: "ok", version: env!("CARGO_PKG_VERSION") })
}

async fn create_cohort(
    State(state): State<Arc<AppState>>,
    Json(body): Json<CreateCohort>,
) -> Result<(StatusCode, Json<Cohort>), (StatusCode, String)> {
    let name = body.name.trim();
    if name.is_empty() || name.len() > 80 {
        return Err((StatusCode::BAD_REQUEST, "name must be 1..80 chars".into()));
    }
    let cohort = Cohort { id: uuid::Uuid::new_v4().to_string(), name: name.to_string(), members: vec![] };
    state.cohorts.write().unwrap().insert(cohort.id.clone(), cohort.clone());
    Ok((StatusCode::CREATED, Json(cohort)))
}

async fn get_cohort(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Cohort>, StatusCode> {
    state.cohorts.read().unwrap().get(&id).cloned().map(Json).ok_or(StatusCode::NOT_FOUND)
}

async fn upsert_member(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<UpsertMember>,
) -> Result<Json<Cohort>, StatusCode> {
    let mut cohorts = state.cohorts.write().unwrap();
    let cohort = cohorts.get_mut(&id).ok_or(StatusCode::NOT_FOUND)?;
    let member = Member {
        user_id: body.user_id,
        display_name: body.display_name,
        cards_known: body.cards_known,
        streak_days: body.streak_days,
    };
    match cohort.members.iter_mut().find(|m| m.user_id == member.user_id) {
        Some(existing) => *existing = member,
        None => cohort.members.push(member),
    }
    Ok(Json(cohort.clone()))
}

/// Leaderboard ordered by cards_known desc, then streak desc, then user_id
/// for a deterministic tie-break.
async fn leaderboard(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Member>>, StatusCode> {
    let cohorts = state.cohorts.read().unwrap();
    let cohort = cohorts.get(&id).ok_or(StatusCode::NOT_FOUND)?;
    let mut members = cohort.members.clone();
    members.sort_by(|a, b| {
        b.cards_known
            .cmp(&a.cards_known)
            .then(b.streak_days.cmp(&a.streak_days))
            .then(a.user_id.cmp(&b.user_id))
    });
    Ok(Json(members))
}

pub fn app(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/api/cohorts", post(create_cohort))
        .route("/api/cohorts/:id", get(get_cohort))
        .route("/api/cohorts/:id/members", post(upsert_member))
        .route("/api/cohorts/:id/leaderboard", get(leaderboard))
        .layer(tower_http::cors::CorsLayer::permissive())
        .with_state(state)
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let state = Arc::new(AppState::default());
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    tracing::info!("cohort-server listening on {addr}");
    axum::serve(listener, app(state)).with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    }).await.expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_and_cohort_flow() {
        let state = Arc::new(AppState::default());
        let app = app(state);

        let res = app.clone().oneshot(Request::builder().uri("/health").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let body = serde_json::json!({"name": "Tuesday Cohort"}).to_string();
        let res = app
            .clone()
            .oneshot(Request::builder().method("POST").uri("/api/cohorts").header("content-type", "application/json").body(Body::from(body)).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let cohort: Cohort = serde_json::from_slice(&bytes).unwrap();

        let member = serde_json::json!({"user_id": "u1", "display_name": "Ada", "cards_known": 10, "streak_days": 2}).to_string();
        let res = app
            .clone()
            .oneshot(Request::builder().method("POST").uri(format!("/api/cohorts/{}/members", cohort.id)).header("content-type", "application/json").body(Body::from(member)).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .clone()
            .oneshot(Request::builder().uri(format!("/api/cohorts/{}/leaderboard", cohort.id)).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let board: Vec<Member> = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(board.len(), 1);
        assert_eq!(board[0].display_name, "Ada");

        let res = app.oneshot(Request::builder().uri("/api/cohorts/missing").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    }
}
