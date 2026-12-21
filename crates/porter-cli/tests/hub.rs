//! `porter hub …` against a fake hub and a fake S3 (two wiremock servers, so two origins).

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::process::Output;
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

const TOKEN: &str = "tok-SECRET-1234567890";
const SLUG: &str = "acme";

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn b64(b: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(b)
}

fn sha(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

/// Runs porter off the async runtime; returns (exit code, stdout, stderr).
async fn porter(
    dir: &Path,
    hub: &str,
    env_url: Option<&str>,
    args: &[&str],
) -> (i32, String, String) {
    let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
    c.arg("--project").arg(dir).args(args);
    c.args(["--url", hub, "--slug", SLUG]);
    c.env("PORTER_HUB_TOKEN", TOKEN);
    match env_url {
        Some(u) => c.env("PORTER_HUB_URL", u),
        None => c.env_remove("PORTER_HUB_URL"),
    };
    c.stdin(std::process::Stdio::null());
    let out: Output = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

async fn run(dir: &Path, hub: &MockServer, args: &[&str]) -> (i32, String, String) {
    porter(dir, &hub.uri(), Some(&hub.uri()), args).await
}

fn project(dir: &Path, media: &[&[u8]]) -> Vec<String> {
    std::fs::write(dir.join("porter.toml"), "[project]\nname = \"demo\"\n").unwrap();
    std::fs::write(dir.join("notes.txt"), "hello").unwrap();
    std::fs::create_dir_all(dir.join(".git")).unwrap();
    media
        .iter()
        .map(|b| {
            let h = sha(b);
            let p = dir.join("media").join(&h[0..2]).join(&h[2..4]);
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(p.join(&h), b).unwrap();
            h
        })
        .collect()
}

/// A WAL-mode db with one committed row, its connection left open (the row stays in the WAL).
fn wal_db(dir: &Path) -> rusqlite::Connection {
    let c = rusqlite::Connection::open(dir.join("project.db")).unwrap();
    c.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))
        .unwrap();
    c.execute_batch("PRAGMA wal_autocheckpoint = 0; CREATE TABLE t(x); INSERT INTO t VALUES (1);")
        .unwrap();
    assert!(dir.join("project.db-wal").exists());
    c
}

/// The CLI's db hash: sha256 with the volatile header fields zeroed.
fn db_hash(p: &Path) -> String {
    let mut b = std::fs::read(p).unwrap();
    for r in [18..20, 24..28, 40..44, 92..100] {
        b[r].fill(0);
    }
    sha(&b)
}

/// A small closed db file.
fn db_bytes() -> Vec<u8> {
    let d = tempfile::tempdir().unwrap();
    let c = rusqlite::Connection::open(d.path().join("x.db")).unwrap();
    c.execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES (7);")
        .unwrap();
    drop(c);
    std::fs::read(d.path().join("x.db")).unwrap()
}

fn api(p: &str) -> String {
    format!("/api/projects/{SLUG}/{p}")
}

fn no_auth(reqs: &[Request]) {
    for r in reqs {
        assert!(
            !r.headers.contains_key("authorization"),
            "auth header sent to storage: {}",
            r.url
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn push_refuses_on_409() {
    let hub = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(
            ResponseTemplate::new(409).set_body_json(json!({"error": "stale", "latest": 3})),
        )
        .expect(1)
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, out, err) = run(d.path(), &hub, &["--json", "hub", "push"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(
        err.contains("hub has version 3; pull first or --force"),
        "{err}"
    );
    assert_eq!(out, "");
    assert!(!d.path().join(".porter-hub.json").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn push_409s_that_are_not_stale_print_the_hub_and_never_suggest_force() {
    for (at, body, want) in [
        (
            "versions/init",
            json!({"error": "The project is archived"}),
            "hub returned 409 Conflict: The project is archived",
        ),
        (
            "versions/init",
            json!({"error": "A run is queued or running on this project; wait for it to end, then pull and push", "run_id": "r-1"}),
            "A run is queued or running on this project; wait for it to end, then pull and push (run r-1)",
        ),
        (
            "versions/commit",
            json!({"error": "The project is archived"}),
            "hub returned 409 Conflict: The project is archived",
        ),
    ] {
        for force in [false, true] {
            let (hub, s3) = (MockServer::start().await, MockServer::start().await);
            Mock::given(method("POST"))
                .and(path(api(at)))
                .respond_with(ResponseTemplate::new(409).set_body_json(body.clone()))
                .with_priority(1)
                .mount(&hub)
                .await;
            mount_push(
                &hub,
                &s3,
                ResponseTemplate::new(201).set_body_json(json!({"number": 1})),
            )
            .await;
            let d = tempfile::tempdir().unwrap();
            project(d.path(), &[]);
            let args: &[&str] = if force {
                &["hub", "push", "--force"]
            } else {
                &["hub", "push"]
            };
            let (code, _, err) = run(d.path(), &hub, args).await;
            assert_eq!(code, 1, "{err}");
            assert!(err.contains(want), "{at} force={force}: {err}");
            assert!(
                !err.contains("--force") && !err.contains("moved on"),
                "{err}"
            );
            let reqs = hub.received_requests().await.unwrap();
            assert_eq!(bodies(&reqs, "versions/init").len(), 1, "never retried");
            assert!(!d.path().join(".porter-hub.json").exists());
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn push_uploads_only_missing_media_and_treats_412_as_uploaded() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let d = tempfile::tempdir().unwrap();
    let hashes = project(d.path(), &[b"one", b"two"]);
    let (have, missing) = (&hashes[0], &hashes[1]);
    std::fs::create_dir_all(d.path().join("uploads")).unwrap();
    std::fs::write(d.path().join("uploads/dump.sql"), "client data").unwrap();
    // A writer that stays open: its commit lives only in project.db-wal.
    let db = wal_db(d.path());
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111",
            "missing": [missing],
            "snapshot_put_url": format!("{}/snap?X-Amz-Signature=abc", s3.uri()),
        })))
        .mount(&hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api(
            "versions/uploads/11111111-1111-1111-1111-111111111111/media-urls",
        )))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            json!({"urls": {missing.as_str(): format!("{}/media/{missing}", s3.uri())}}),
        ))
        .expect(1)
        .mount(&hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api("versions/commit")))
        .respond_with(
            ResponseTemplate::new(201).set_body_json(json!({"number": 4, "created_at": "x"})),
        )
        .expect(1)
        .mount(&hub)
        .await;
    // The snapshot is "already there" (a retried push): 412 counts as uploaded.
    Mock::given(method("PUT"))
        .and(path("/snap"))
        .and(header("if-none-match", "*"))
        .respond_with(ResponseTemplate::new(412))
        .expect(1)
        .mount(&s3)
        .await;
    Mock::given(method("PUT"))
        .and(path(format!("/media/{missing}")))
        .and(header("if-none-match", "*"))
        .and(header(
            "x-amz-checksum-sha256",
            b64(&Sha256::digest(b"two")).as_str(),
        ))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&s3)
        .await;

    let (code, out, err) = run(d.path(), &hub, &["--json", "hub", "push", "-m", "hi"]).await;
    assert_eq!(code, 0, "{err}");
    let events: Vec<Value> = out
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(events.last().unwrap()["event"], "hub-pushed");
    assert_eq!(events.last().unwrap()["version"], 4);

    let s3_reqs = s3.received_requests().await.unwrap();
    assert_eq!(s3_reqs.len(), 2, "only the snapshot and the missing media");
    assert!(!s3_reqs.iter().any(|r| r.url.path().contains(have.as_str())));
    no_auth(&s3_reqs);

    let hub_reqs = hub.received_requests().await.unwrap();
    let init: Value = serde_json::from_slice(&hub_reqs[0].body).unwrap();
    assert_eq!(init["media_hashes"].as_array().unwrap().len(), 2);
    assert_eq!(init["base_version"], Value::Null);
    // The snapshot holds porter.toml and notes.txt, never media/ or dot-entries.
    let snap = &s3_reqs
        .iter()
        .find(|r| r.url.path() == "/snap")
        .unwrap()
        .body;
    assert_eq!(init["snapshot_sha256"], sha(snap));
    let mut ar = tar::Archive::new(zstd::Decoder::new(&snap[..]).unwrap());
    let names: Vec<String> = ar
        .entries()
        .unwrap()
        .map(|e| e.unwrap().path().unwrap().display().to_string())
        .collect();
    assert_eq!(
        names,
        ["notes.txt", "porter.toml", "project.db"],
        "no media/, uploads/, dot-entries or -wal/-shm"
    );
    // The packed db is a consistent copy that includes the WAL-only commit.
    let mut ar = tar::Archive::new(zstd::Decoder::new(&snap[..]).unwrap());
    let packed = tempfile::tempdir().unwrap();
    for e in ar.entries().unwrap() {
        let mut e = e.unwrap();
        if e.path().unwrap().to_str() == Some("project.db") {
            e.unpack(packed.path().join("project.db")).unwrap();
        }
    }
    let copy = rusqlite::Connection::open(packed.path().join("project.db")).unwrap();
    let n: i64 = copy
        .query_row("SELECT count(*) FROM t", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    drop((copy, db));
    let commit: Value = serde_json::from_slice(&hub_reqs.last().unwrap().body).unwrap();
    assert_eq!(commit["message"], "hi");

    let sync: Value =
        serde_json::from_str(&std::fs::read_to_string(d.path().join(".porter-hub.json")).unwrap())
            .unwrap();
    assert_eq!(sync["version"], 4);
    assert_eq!(sync["project"], SLUG);
    assert_eq!(
        sync["porter_toml_sha256"],
        sha(b"[project]\nname = \"demo\"\n")
    );
    assert_eq!(
        sync["project_db_sha256"],
        db_hash(&packed.path().join("project.db")),
        "the sync records the bytes that were pushed"
    );
}

fn tar_zst(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut b = tar::Builder::new(zstd::Encoder::new(Vec::new(), 3).unwrap());
    for (name, data) in files {
        let mut h = tar::Header::new_gnu();
        h.set_size(data.len() as u64);
        h.set_mode(0o644);
        h.set_entry_type(tar::EntryType::Regular);
        // Raw name bytes, so a hostile `../x` can be written (set_path refuses it).
        let raw = &mut h.as_old_mut().name;
        raw[..name.len()].copy_from_slice(name.as_bytes());
        h.set_cksum();
        b.append(&h, *data).unwrap();
    }
    b.into_inner().unwrap().finish().unwrap()
}

async fn serve_version(hub: &MockServer, s3: &MockServer, n: u64, snap: &[u8], media: &[&[u8]]) {
    let hashes: Vec<String> = media.iter().map(|m| sha(m)).collect();
    Mock::given(method("GET"))
        .and(path(api(&format!("versions/{n}"))))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "number": n, "snapshot_sha256": sha(snap),
            "snapshot_get_url": format!("{}/snap/{n}", s3.uri()),
            "media_hashes": hashes,
        })))
        .mount(hub)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/snap/{n}")))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(snap.to_vec()))
        .mount(s3)
        .await;
    let urls: serde_json::Map<String, Value> = hashes
        .iter()
        .map(|h| (h.clone(), json!(format!("{}/m/{h}", s3.uri()))))
        .collect();
    Mock::given(method("POST"))
        .and(path(api("media/urls")))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"urls": urls, "missing": []})),
        )
        .mount(hub)
        .await;
    for (h, m) in hashes.iter().zip(media) {
        Mock::given(method("GET"))
            .and(path(format!("/m/{h}")))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(m.to_vec()))
            .mount(s3)
            .await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_downloads_verifies_and_records_the_sync() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let dbb = db_bytes();
    let snap = tar_zst(&[
        ("porter.toml", b"[project]\nname = \"p\"\n"),
        ("project.db", &dbb),
        ("raw/a.json", b"{}"),
    ]);
    serve_version(&hub, &s3, 7, &snap, &[b"img"]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, out, err) = run(
        d.path(),
        &hub,
        &["--json", "hub", "pull", "--version", "7", "--force"],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    assert!(out.contains("\"hub-pulled\""), "{out}");
    assert_eq!(std::fs::read(d.path().join("raw/a.json")).unwrap(), b"{}");
    let h = sha(b"img");
    assert_eq!(
        std::fs::read(
            d.path()
                .join("media")
                .join(&h[0..2])
                .join(&h[2..4])
                .join(&h)
        )
        .unwrap(),
        b"img"
    );
    no_auth(&s3.received_requests().await.unwrap());
    // A clean pull is followed by another one without --force, even after the db was
    // opened in WAL mode (which changes header bytes, not data).
    drop(wal_db_open_close(d.path()));
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--version", "7"]).await;
    assert_eq!(code, 0, "{err}");
    // A real change to the db is caught.
    let c = rusqlite::Connection::open(d.path().join("project.db")).unwrap();
    c.execute("INSERT INTO t VALUES (8)", []).unwrap();
    drop(c);
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--version", "7"]).await;
    assert_eq!(code, 1);
    assert!(
        err.contains("project.db changed since the last sync (v7)"),
        "{err}"
    );
    // And the sync-file fallback: no --url/--slug needed after a pull.
    let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
    c.arg("--project")
        .arg(d.path())
        .args(["hub", "pull", "--force"]);
    c.env("PORTER_HUB_TOKEN", TOKEN)
        .env("PORTER_HUB_URL", hub.uri());
    let out = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    // No version list is mocked: reaching the hub at all proves url+slug came from the sync file.
    assert!(
        hub.received_requests()
            .await
            .unwrap()
            .iter()
            .any(|r| r.url.path() == api("versions")),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Opens the db the way the engine does (WAL), then closes it.
fn wal_db_open_close(dir: &Path) -> rusqlite::Connection {
    let c = rusqlite::Connection::open(dir.join("project.db")).unwrap();
    c.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))
        .unwrap();
    c
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_refuses_on_local_changes() {
    let hub = MockServer::start().await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    // No sync file, non-empty project.
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull"]).await;
    assert_eq!(code, 1);
    assert!(err.contains("--force"), "{err}");
    // A sync file whose porter.toml hash no longer matches.
    std::fs::write(
        d.path().join(".porter-hub.json"),
        json!({"hub": hub.uri(), "project": SLUG, "version": 2,
               "project_db_sha256": null, "porter_toml_sha256": sha(b"old")})
        .to_string(),
    )
    .unwrap();
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull"]).await;
    assert_eq!(code, 1);
    assert!(
        err.contains("porter.toml changed since the last sync (v2)"),
        "{err}"
    );
    assert!(hub.received_requests().await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_rejects_an_unsafe_tar_entry() {
    let parent = tempfile::tempdir().unwrap();
    let abs = parent.path().join("abs.txt");
    let abs_s = abs.to_str().unwrap().to_string();
    for (n, bad, msg) in [
        (1u64, "../../../escaped.txt", "unsafe path"),
        (2, abs_s.as_str(), "unsafe path"),
        (3, "Media/x", "unexpected entry"),
        (4, "uploads/dump.sql", "unexpected entry"),
    ] {
        let (hub, s3) = (MockServer::start().await, MockServer::start().await);
        let snap = tar_zst(&[("porter.toml", b"x"), (bad, b"pwned")]);
        serve_version(&hub, &s3, n, &snap, &[]).await;
        let d = parent.path().join(format!("proj{n}/a/b/c"));
        std::fs::create_dir_all(&d).unwrap();
        let (code, _, err) = run(&d, &hub, &["hub", "pull", "--version", &n.to_string()]).await;
        assert_eq!(code, 1, "{bad}: {err}");
        assert!(err.contains(msg), "{bad}: {err}");
        assert!(!parent.path().join(format!("proj{n}/escaped.txt")).exists());
        assert!(!abs.exists());
        assert!(!d.join("porter.toml").exists(), "nothing is swapped in");
        let leftovers: Vec<_> = std::fs::read_dir(&d).unwrap().collect();
        assert!(leftovers.is_empty(), "staging cleaned up");
    }
}

const EV1: &str = r#"{"v":1,"event":"stage-started","stage":"analyse","run":"0192f3a0-0000-7000-8000-000000000000"}"#;
const EV2: &str = r#"{"event":"hub-note","kind":"access-gap","message":"wp-db skipped"}"#;
const EV3: &str =
    r#"{"v":1,"event":"progress","stage":"analyse","done":1,"total":2,"label":"pages"}"#;
const RUN_ID: &str = "22222222-2222-2222-2222-222222222222";

fn end_event(state: &str, exit: i64) -> String {
    format!(
        "event: end\ndata: {}\n\n",
        json!({"id": RUN_ID, "state": state, "exit_code": exit, "result_version": null, "error": null})
    )
}

async fn mount_run(hub: &MockServer) {
    Mock::given(method("POST"))
        .and(path(api("runs")))
        .respond_with(
            ResponseTemplate::new(201)
                .set_body_json(json!({"id": RUN_ID, "state": "queued", "base_version": 1})),
        )
        .mount(hub)
        .await;
}

fn sse(body: String) -> ResponseTemplate {
    ResponseTemplate::new(200)
        .insert_header("content-type", "text/event-stream")
        .set_body_string(body)
}

#[tokio::test(flavor = "multi_thread")]
async fn run_streams_events_as_ndjson() {
    let hub = MockServer::start().await;
    mount_run(&hub).await;
    Mock::given(method("GET"))
        .and(path(api(&format!("runs/{RUN_ID}/events"))))
        .respond_with(sse(format!(
            "retry: 10\n\nid: 1\ndata: {EV1}\n\n: ping\n\nid: 2\ndata: {EV2}\n\nid: 3\ndata: not json\n\n{}",
            end_event("finished", 2)
        )))
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    let (code, out, err) = run(d.path(), &hub, &["--json", "hub", "run", "analyse"]).await;
    assert_eq!(code, 2, "finished with porter exit 2: {err}");
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[1], EV1, "porter events verbatim");
    assert_eq!(
        serde_json::from_str::<Value>(lines[2]).unwrap(),
        json!({"v": 1, "event": "hub-note", "kind": "access-gap", "message": "wp-db skipped"}),
        "hub events get v:1"
    );
    assert_eq!(
        serde_json::from_str::<Value>(lines[3]).unwrap(),
        json!({"v": 1, "event": "hub-malformed", "line": "not json"})
    );
    for l in &lines {
        let v: Value = serde_json::from_str(l).expect("pure NDJSON");
        assert_eq!(v["v"], 1, "{l}");
    }
    let post: Value =
        serde_json::from_slice(&hub.received_requests().await.unwrap()[0].body).unwrap();
    assert_eq!(post["stages"], json!(["analyse"]));
    assert_eq!(post["apply"], false);

    // Human mode renders like a local run, on stderr.
    let (code, out, err) = run(d.path(), &hub, &["hub", "run", "analyse"]).await;
    assert_eq!(code, 2);
    assert_eq!(out, "");
    assert!(err.contains("analyse: started"), "{err}");
    assert!(err.contains("hub: wp-db skipped"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn run_reconnects_with_last_event_id() {
    let hub = MockServer::start().await;
    mount_run(&hub).await;
    let events = api(&format!("runs/{RUN_ID}/events"));
    Mock::given(method("GET"))
        .and(path(events.clone()))
        .and(header("last-event-id", "2"))
        .respond_with(sse(format!(
            "id: 3\ndata: {EV3}\n\n{}",
            end_event("cancelled", 3)
        )))
        .with_priority(1)
        .mount(&hub)
        .await;
    // The first connection drops after two events.
    Mock::given(method("GET"))
        .and(path(events))
        .respond_with(sse(format!(
            "retry: 10\n\nid: 1\ndata: {EV1}\n\nid: 2\ndata: {EV2}\n\n"
        )))
        .with_priority(2)
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    let (code, out, err) = run(d.path(), &hub, &["--json", "hub", "run", "all"]).await;
    assert_eq!(code, 3, "cancelled maps to 3: {err}");
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[1], EV1);
    assert!(lines[2].contains("\"hub-note\""));
    assert_eq!(lines[3], EV3);
    let post: Value =
        serde_json::from_slice(&hub.received_requests().await.unwrap()[0].body).unwrap();
    assert_eq!(post["stages"], "all");
}

#[tokio::test(flavor = "multi_thread")]
async fn apply_without_confirm_host_is_refused() {
    let hub = MockServer::start().await;
    let d = tempfile::tempdir().unwrap();
    let (code, out, err) = run(d.path(), &hub, &["--json", "hub", "run", "load", "--apply"]).await;
    assert_eq!(code, 2);
    assert_eq!(out, "");
    assert!(err.contains("--confirm-host"), "{err}");
    assert!(hub.received_requests().await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn apply_refusals_from_the_hub_are_printed() {
    for msg in [
        "Apply load on its own after a dry run",
        "v3 has 2 open errors; fix them and push before applying",
        "Run a dry-run load first: v3 has none on record",
    ] {
        let hub = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path(api("runs")))
            .respond_with(ResponseTemplate::new(400).set_body_json(json!({"error": msg})))
            .expect(1)
            .mount(&hub)
            .await;
        let d = tempfile::tempdir().unwrap();
        let args = [
            "hub",
            "run",
            "all",
            "--apply",
            "--confirm-host",
            "cms.example.com",
        ];
        let (code, out, err) = run(d.path(), &hub, &args).await;
        assert_eq!(code, 1, "{err}");
        assert_eq!(out, "");
        assert!(
            err.contains(&format!("hub returned 400 Bad Request: {msg}")),
            "{err}"
        );
        let post: Value = hub.received_requests().await.unwrap()[0]
            .body_json()
            .unwrap();
        assert_eq!(
            (post["stages"].clone(), post["apply"].clone()),
            (json!("all"), json!(true))
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn token_never_printed() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(401).set_body_json(json!({"error": "unauthorized"})))
        .mount(&hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111", "missing": [],
            "snapshot_put_url": format!("{}/snap", s3.uri()),
        })))
        .mount(&hub)
        .await;
    Mock::given(method("PUT"))
        .respond_with(
            ResponseTemplate::new(403).set_body_string("<Error><Code>AccessDenied</Code></Error>"),
        )
        .mount(&s3)
        .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    for args in [
        &["-vvv", "hub", "whoami"][..],
        &["-vvv", "--json", "hub", "uploads"],
        &["-vvv", "hub", "push"],
        &["-vvv", "hub", "pull", "--force"],
    ] {
        let (code, out, err) = run(d.path(), &hub, args).await;
        assert_eq!(code, 1, "{args:?}: {err}");
        assert!(
            !out.contains(TOKEN) && !err.contains(TOKEN),
            "{args:?} leaked the token"
        );
        assert!(!err.contains("SECRET"), "{args:?}");
    }
    // The hub did get it, as a bearer token; storage never did.
    let reqs = hub.received_requests().await.unwrap();
    assert_eq!(
        reqs[0].headers["authorization"],
        format!("Bearer {TOKEN}").as_str()
    );
    no_auth(&s3.received_requests().await.unwrap());
}

#[tokio::test(flavor = "multi_thread")]
async fn env_token_only_goes_to_the_hub_named_by_porter_hub_url() {
    let (hub, other) = (MockServer::start().await, MockServer::start().await);
    Mock::given(method("GET"))
        .and(path("/api/auth/get-session"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"user": {"id": "u", "email": "a@b.c", "name": "A"}})),
        )
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    // porter.toml points at another origin than PORTER_HUB_URL: refused, nothing sent.
    std::fs::write(
        d.path().join("porter.toml"),
        format!("[hub]\nurl = \"{}\"\nproject = \"{SLUG}\"\n", other.uri()),
    )
    .unwrap();
    let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
    c.arg("--project")
        .arg(d.path())
        .args(["hub", "whoami"])
        .env("PORTER_HUB_TOKEN", TOKEN)
        .env("PORTER_HUB_URL", hub.uri());
    let out = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    let err = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(1));
    assert!(
        err.contains("PORTER_HUB_TOKEN") && err.contains("PORTER_HUB_URL"),
        "{err}"
    );
    assert!(err.contains(&other.uri()), "{err}");
    assert!(!err.contains(TOKEN));
    assert!(other.received_requests().await.unwrap().is_empty());
    // Unset PORTER_HUB_URL: refused too.
    let (code, _, err) = porter(d.path(), &other.uri(), None, &["hub", "whoami"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(other.received_requests().await.unwrap().is_empty());
    // Matching PORTER_HUB_URL: works.
    let (code, out, err) = run(d.path(), &hub, &["hub", "whoami"]).await;
    assert_eq!(code, 0, "{err}");
    assert!(out.contains("a@b.c"));
}

#[tokio::test(flavor = "multi_thread")]
async fn link_keeps_comments() {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(
        d.path().join("porter.toml"),
        "# mine\n[project]\nname = \"x\" # keep\n",
    )
    .unwrap();
    let (code, _, err) = porter(
        d.path(),
        "https://hub.example.com/",
        None,
        &["hub", "link", "acme"],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    let t = std::fs::read_to_string(d.path().join("porter.toml")).unwrap();
    assert!(t.contains("# mine") && t.contains("# keep"), "{t}");
    assert!(
        t.contains("[hub]\nurl = \"https://hub.example.com\"\nproject = \"acme\""),
        "{t}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn link_create_makes_the_project_then_links_it() {
    let hub = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/projects"))
        .and(header("authorization", format!("Bearer {TOKEN}").as_str()))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({"slug": "acme"})))
        .expect(1)
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let args = ["hub", "link", "acme", "--create", "--name", "Acme Ltd"];
    let (code, _, err) = run(d.path(), &hub, &args).await;
    assert_eq!(code, 0, "{err}");
    let post: Value = hub.received_requests().await.unwrap()[0]
        .body_json()
        .unwrap();
    assert_eq!(post, json!({"name": "Acme Ltd", "slug": "acme"}));
    let t = std::fs::read_to_string(d.path().join("porter.toml")).unwrap();
    assert!(t.contains("project = \"acme\""), "{t}");

    // Refused (not staff, or the slug is taken): the hub's message, and porter.toml untouched.
    let hub = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/projects"))
        .respond_with(
            ResponseTemplate::new(403)
                .set_body_json(json!({"error": "Only staff can create projects"})),
        )
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, _, err) = run(d.path(), &hub, &["hub", "link", "acme", "--create"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("Only staff can create projects"), "{err}");
    let posted: Value = hub.received_requests().await.unwrap()[0]
        .body_json()
        .unwrap();
    assert_eq!(posted["name"], "acme", "name defaults to the slug");
    assert!(
        !std::fs::read_to_string(d.path().join("porter.toml"))
            .unwrap()
            .contains("[hub]")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_refuses_while_another_process_has_the_db_open() {
    let hub = MockServer::start().await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let db = wal_db(d.path());
    // Even with --force: replacing an open db would lose that process's writes.
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--force"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("open in another porter process"), "{err}");
    assert!(hub.received_requests().await.unwrap().is_empty());
    let n: i64 = db
        .query_row("SELECT count(*) FROM t", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1, "the open connection's data is intact");
}

#[tokio::test(flavor = "multi_thread")]
#[cfg(unix)]
async fn push_refuses_a_nested_symlink() {
    let hub = MockServer::start().await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    std::fs::create_dir_all(d.path().join("raw")).unwrap();
    std::os::unix::fs::symlink("../porter.toml", d.path().join("raw/link")).unwrap();
    let (code, _, err) = run(d.path(), &hub, &["hub", "push"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(
        err.contains("raw/link is a symlink or special file"),
        "{err}"
    );
    assert!(hub.received_requests().await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
#[cfg(unix)]
async fn a_failed_swap_rolls_back() {
    use std::os::unix::fs::PermissionsExt;
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[("porter.toml", b"new"), ("reports/r.html", b"new")]);
    serve_version(&hub, &s3, 1, &snap, &[]).await;
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("porter.toml"), "old").unwrap();
    let reports = d.path().join("reports");
    std::fs::create_dir(&reports).unwrap();
    std::fs::write(reports.join("r.html"), "old").unwrap();
    // A folder without write permission can't move to another parent (its `..` changes).
    std::fs::set_permissions(&reports, std::fs::Permissions::from_mode(0o555)).unwrap();
    let (code, _, err) = run(
        d.path(),
        &hub,
        &["hub", "pull", "--force", "--version", "1"],
    )
    .await;
    std::fs::set_permissions(&reports, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("left as it was"), "{err}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("porter.toml")).unwrap(),
        "old"
    );
    assert_eq!(
        std::fs::read_to_string(reports.join("r.html")).unwrap(),
        "old"
    );
    assert!(!d.path().join(".porter-hub-pull.bak").exists());
    assert!(!d.path().join(".porter-hub-pull.tmp").exists());
    assert!(!d.path().join(".porter-hub.json").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn crashed_pull_leftovers() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[("porter.toml", b"new")]);
    serve_version(&hub, &s3, 1, &snap, &[]).await;
    let d = tempfile::tempdir().unwrap();
    // A .bak (crash mid-swap): refuse, with recovery steps, for pull and push.
    std::fs::create_dir_all(d.path().join(".porter-hub-pull.bak")).unwrap();
    for args in [
        &["hub", "pull", "--force", "--version", "1"][..],
        &["hub", "push"],
    ] {
        std::fs::write(d.path().join("porter.toml"), "x").unwrap();
        let (code, _, err) = run(d.path(), &hub, args).await;
        assert_eq!(code, 1, "{err}");
        assert!(
            err.contains("interrupted") && err.contains("move every entry"),
            "{err}"
        );
    }
    // Only a .tmp (crash before the swap): cleaned up, and the pull goes ahead.
    std::fs::remove_dir(d.path().join(".porter-hub-pull.bak")).unwrap();
    std::fs::create_dir_all(d.path().join(".porter-hub-pull.tmp/new")).unwrap();
    let (code, _, err) = run(
        d.path(),
        &hub,
        &["hub", "pull", "--force", "--version", "1"],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("porter.toml")).unwrap(),
        "new"
    );
    assert!(!d.path().join(".porter-hub-pull.tmp").exists());
}

async fn mount_push(hub: &MockServer, s3: &MockServer, commit: ResponseTemplate) {
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111", "missing": ["zz", "../x"],
            "snapshot_put_url": format!("{}/snap", s3.uri()),
        })))
        .mount(hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api("versions/commit")))
        .respond_with(commit)
        .mount(hub)
        .await;
    Mock::given(method("PUT"))
        .respond_with(ResponseTemplate::new(200))
        .mount(s3)
        .await;
}

fn bodies(reqs: &[Request], p: &str) -> Vec<Value> {
    reqs.iter()
        .filter(|r| r.url.path() == api(p))
        .map(|r| serde_json::from_slice(&r.body).unwrap())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn push_force_reinits_on_the_latest() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    // init: 409 once, then the normal mock. Bogus `missing` hashes are ignored.
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(
            ResponseTemplate::new(409).set_body_json(json!({"error": "stale", "latest": 5})),
        )
        .up_to_n_times(1)
        .with_priority(1)
        .mount(&hub)
        .await;
    mount_push(
        &hub,
        &s3,
        ResponseTemplate::new(201).set_body_json(json!({"number": 6})),
    )
    .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, _, err) = run(d.path(), &hub, &["hub", "push", "--force"]).await;
    assert_eq!(code, 0, "{err}");
    let reqs = hub.received_requests().await.unwrap();
    let inits = bodies(&reqs, "versions/init");
    assert_eq!(inits.len(), 2);
    assert_eq!(inits[1]["base_version"], 5);
    assert_eq!(bodies(&reqs, "versions/commit")[0]["base_version"], 5);
    assert!(!reqs.iter().any(|r| r.url.path().contains("media-urls")));
}

#[tokio::test(flavor = "multi_thread")]
async fn push_409_on_commit_reinits_with_force_and_refuses_without() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    Mock::given(method("POST"))
        .and(path(api("versions/commit")))
        .respond_with(
            ResponseTemplate::new(409).set_body_json(json!({"error": "stale", "latest": 9})),
        )
        .up_to_n_times(1)
        .with_priority(1)
        .mount(&hub)
        .await;
    mount_push(
        &hub,
        &s3,
        ResponseTemplate::new(201).set_body_json(json!({"number": 10})),
    )
    .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, _, err) = run(d.path(), &hub, &["hub", "push", "--force"]).await;
    assert_eq!(code, 0, "{err}");
    let reqs = hub.received_requests().await.unwrap();
    assert_eq!(bodies(&reqs, "versions/init")[1]["base_version"], 9);

    let hub2 = MockServer::start().await;
    mount_push(
        &hub2,
        &s3,
        ResponseTemplate::new(409).set_body_json(json!({"error": "stale", "latest": 9})),
    )
    .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, _, err) = run(d.path(), &hub2, &["hub", "push"]).await;
    assert_eq!(code, 1);
    assert!(
        err.contains("hub has version 9; pull first or --force"),
        "{err}"
    );
    let (code, _, err) = run(d.path(), &hub2, &["hub", "push", "--force"]).await;
    assert_eq!(code, 1);
    assert!(err.contains("moved on again while pushing"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn storage_errors_never_show_the_presigned_url() {
    let hub = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111", "missing": [],
            "snapshot_put_url": "http://127.0.0.1:1/snap?X-Amz-Signature=SIGSECRET",
        })))
        .mount(&hub)
        .await;
    let d = tempfile::tempdir().unwrap();
    project(d.path(), &[]);
    let (code, _, err) = run(d.path(), &hub, &["-vvv", "hub", "push"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("upload failed"), "{err}");
    assert!(!err.contains("SIGSECRET"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn uploads_get_verifies_and_never_overwrites() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let body = b"-- dump".to_vec();
    for (id, digest) in [("u1", sha(&body)), ("u2", sha(b"other"))] {
        Mock::given(method("GET"))
            .and(path(api(&format!("uploads/{id}/download"))))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "url": format!("{}/dl/{id}", s3.uri()), "filename": "../my dump.sql",
                "size": body.len(), "sha256": digest, "expires_in": 900,
            })))
            .mount(&hub)
            .await;
        Mock::given(method("GET"))
            .and(path(format!("/dl/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(body.clone()))
            .mount(&s3)
            .await;
    }
    let d = tempfile::tempdir().unwrap();
    let (code, _, err) = run(d.path(), &hub, &["hub", "uploads", "get", "u1"]).await;
    assert_eq!(code, 0, "{err}");
    let saved = d.path().join("uploads/_my dump.sql");
    assert_eq!(std::fs::read(&saved).unwrap(), body);
    let (code, _, err) = run(d.path(), &hub, &["hub", "uploads", "get", "u1"]).await;
    assert_eq!(code, 1);
    assert!(err.contains("already exists"), "{err}");
    assert_eq!(std::fs::read(&saved).unwrap(), body);
    let out = d.path().join("other.sql");
    let (code, _, err) = run(
        d.path(),
        &hub,
        &[
            "hub",
            "uploads",
            "get",
            "u2",
            "--out",
            out.to_str().unwrap(),
        ],
    )
    .await;
    assert_eq!(code, 1);
    assert!(err.contains("wrong sha256"), "{err}");
    assert!(!out.exists());
    let stray: Vec<_> = std::fs::read_dir(d.path())
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(".porter-dl"))
        .collect();
    assert!(stray.is_empty());
    no_auth(&s3.received_requests().await.unwrap());
}

#[tokio::test(flavor = "multi_thread")]
async fn sync_project_only_counts_for_its_own_hub() {
    let (a, b) = (MockServer::start().await, MockServer::start().await);
    let d = tempfile::tempdir().unwrap();
    std::fs::write(
        d.path().join(".porter-hub.json"),
        json!({"hub": a.uri(), "project": SLUG, "version": 1,
               "project_db_sha256": null, "porter_toml_sha256": null})
        .to_string(),
    )
    .unwrap();
    let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
    c.arg("--project")
        .arg(d.path())
        .args(["hub", "uploads", "--url", &b.uri()])
        .env("PORTER_HUB_TOKEN", TOKEN)
        .env("PORTER_HUB_URL", b.uri());
    let out = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("no hub project"));
    assert!(b.received_requests().await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_snapshot_keeps_its_own_wal() {
    // A db whose last commit is only in its WAL, packed as the db plus the WAL.
    let src = tempfile::tempdir().unwrap();
    let c = wal_db(src.path());
    let (db, wal) = (
        std::fs::read(src.path().join("project.db")).unwrap(),
        std::fs::read(src.path().join("project.db-wal")).unwrap(),
    );
    drop(c);
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[
        ("porter.toml", b"x"),
        ("project.db", &db),
        ("project.db-wal", &wal),
    ]);
    serve_version(&hub, &s3, 1, &snap, &[]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--version", "1"]).await;
    assert_eq!(code, 0, "{err}");
    // Had the swap moved the new WAL aside as a "sidecar", the row would be gone.
    let c = rusqlite::Connection::open(d.path().join("project.db")).unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM t", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    assert!(!d.path().join(".porter-hub-pull.tmp").exists());
    assert!(!d.path().join(".porter-hub-pull.bak").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_refuses_top_level_names_differing_only_by_case() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[("raw/a", b"1"), ("Raw/b", b"2")]);
    serve_version(&hub, &s3, 1, &snap, &[]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--version", "1"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("differ only by case: raw and Raw"), "{err}");
    assert_eq!(
        std::fs::read_dir(d.path()).unwrap().count(),
        0,
        "nothing swapped in"
    );
}

/// `porter <args>` in `dir`, with no hub flags; returns (exit code, stderr).
async fn local(dir: &Path, args: &[&str]) -> (i32, String) {
    let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
    c.arg("--project").arg(dir).args(args);
    c.stdin(std::process::Stdio::null());
    let out = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

fn sync_file(dir: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(dir.join(".porter-hub.json")).unwrap()).unwrap()
}

fn media_file(dir: &Path, h: &str) -> std::path::PathBuf {
    dir.join("media").join(&h[0..2]).join(&h[2..4]).join(h)
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_no_media_skips_media_until_a_later_pull() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[
        ("porter.toml", b"[project]\nname = \"p\"\n"),
        ("project.db", &db_bytes()),
    ]);
    serve_version(&hub, &s3, 7, &snap, &[b"img", b"pic"]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, out, err) = run(
        d.path(),
        &hub,
        &[
            "--json",
            "hub",
            "pull",
            "--version",
            "7",
            "--force",
            "--no-media",
        ],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    let ev: Value = serde_json::from_str(out.lines().last().unwrap()).unwrap();
    assert_eq!(ev["event"], "hub-pulled");
    assert_eq!(ev["media_downloaded"], 0);
    assert_eq!(ev["media_skipped"], 2);
    let s3_paths: Vec<String> = s3
        .received_requests()
        .await
        .unwrap()
        .iter()
        .map(|r| r.url.path().to_string())
        .collect();
    assert_eq!(s3_paths, ["/snap/7"], "only the snapshot");
    let hub_reqs = hub.received_requests().await.unwrap();
    assert!(!hub_reqs.iter().any(|r| r.url.path() == api("media/urls")));
    let (img, pic) = (sha(b"img"), sha(b"pic"));
    assert!(!media_file(d.path(), &img).exists());
    assert_eq!(sync_file(d.path())["media_not_pulled"], json!([img, pic]));

    // A local load refuses rather than reading the media as missing.
    let (code, err) = local(d.path(), &["load"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(
        err.contains("2 media not downloaded; run `porter hub pull` to fetch them"),
        "{err}"
    );

    // A plain pull (no --force: nothing changed locally) fetches them.
    let (code, _, err) = run(d.path(), &hub, &["hub", "pull", "--version", "7"]).await;
    assert_eq!(code, 0, "{err}");
    assert_eq!(std::fs::read(media_file(d.path(), &img)).unwrap(), b"img");
    assert_eq!(std::fs::read(media_file(d.path(), &pic)).unwrap(), b"pic");
    assert!(sync_file(d.path()).get("media_not_pulled").is_none());
    let (_, err) = local(d.path(), &["load"]).await;
    assert!(!err.contains("not downloaded"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn push_after_a_no_media_pull_keeps_the_media_and_uploads_none() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[
        ("porter.toml", b"[project]\nname = \"p\"\n"),
        ("project.db", &db_bytes()),
    ]);
    serve_version(&hub, &s3, 7, &snap, &[b"img"]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, _, err) = run(
        d.path(),
        &hub,
        &["hub", "pull", "--version", "7", "--force", "--no-media"],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    // One local media file the hub lacks, next to the one never downloaded.
    let local_h = project(d.path(), &[b"new"]).remove(0);
    let img = sha(b"img");
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111", "missing": [local_h],
            "snapshot_put_url": format!("{}/snap-put", s3.uri()),
        })))
        .mount(&hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api(
            "versions/uploads/11111111-1111-1111-1111-111111111111/media-urls",
        )))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            json!({"urls": {local_h.as_str(): format!("{}/put/{local_h}", s3.uri())}}),
        ))
        .mount(&hub)
        .await;
    Mock::given(method("POST"))
        .and(path(api("versions/commit")))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({"number": 8})))
        .mount(&hub)
        .await;
    Mock::given(method("PUT"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&s3)
        .await;
    let (code, _, err) = run(d.path(), &hub, &["hub", "push", "--force"]).await;
    assert_eq!(code, 0, "{err}");
    let reqs = hub.received_requests().await.unwrap();
    let init = &bodies(&reqs, "versions/init")[0];
    let mut want = vec![img.clone(), local_h.clone()];
    want.sort();
    assert_eq!(
        init["media_hashes"],
        json!(want),
        "nothing reads as deleted"
    );
    let puts: Vec<String> = s3
        .received_requests()
        .await
        .unwrap()
        .iter()
        .filter(|r| r.method.as_str() == "PUT")
        .map(|r| r.url.path().to_string())
        .collect();
    assert_eq!(puts, ["/snap-put".to_string(), format!("/put/{local_h}")]);
    let sync = sync_file(d.path());
    assert_eq!(sync["version"], 8);
    assert_eq!(sync["media_not_pulled"], json!([img]), "still to fetch");
}

#[tokio::test(flavor = "multi_thread")]
async fn push_refuses_when_the_hub_lacks_media_that_was_never_pulled() {
    let (hub, s3) = (MockServer::start().await, MockServer::start().await);
    let snap = tar_zst(&[("porter.toml", b"[project]\nname = \"p\"\n")]);
    serve_version(&hub, &s3, 7, &snap, &[b"img"]).await;
    let d = tempfile::tempdir().unwrap();
    let (code, _, err) = run(
        d.path(),
        &hub,
        &["hub", "pull", "--version", "7", "--force", "--no-media"],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    let img = sha(b"img");
    Mock::given(method("POST"))
        .and(path(api("versions/init")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "upload_id": "11111111-1111-1111-1111-111111111111", "missing": [img],
            "snapshot_put_url": format!("{}/snap-put", s3.uri()),
        })))
        .mount(&hub)
        .await;
    let (code, _, err) = run(d.path(), &hub, &["hub", "push"]).await;
    assert_eq!(code, 1, "{err}");
    assert!(err.contains("1 media not downloaded"), "{err}");
    let reqs = hub.received_requests().await.unwrap();
    assert!(!reqs.iter().any(|r| r.url.path() == api("versions/commit")));
    assert!(
        !s3.received_requests()
            .await
            .unwrap()
            .iter()
            .any(|r| r.method.as_str() == "PUT")
    );
}

/// Against a real hub: `PORTER_HUB_TEST_URL`, `PORTER_HUB_TOKEN`, `PORTER_HUB_TEST_SLUG`.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn real_hub_whoami_and_pull() {
    let Ok(url) = std::env::var("PORTER_HUB_TEST_URL") else {
        return;
    };
    let slug = std::env::var("PORTER_HUB_TEST_SLUG").unwrap_or_else(|_| "demo-wxr".into());
    let d = tempfile::tempdir().unwrap();
    for args in [vec!["hub", "whoami"], vec!["hub", "pull", "--force"]] {
        let mut c = std::process::Command::new(env!("CARGO_BIN_EXE_porter"));
        c.arg("--project")
            .arg(d.path())
            .args(&args)
            .args(["--url", &url, "--slug", &slug]);
        c.env("PORTER_HUB_URL", &url);
        let out = c.output().unwrap();
        assert!(
            out.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    assert!(d.path().join("porter.toml").exists());
}
