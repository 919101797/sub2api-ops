#[tokio::main(flavor = "current_thread")]
async fn main() -> anyhow::Result<()> {
    let relay = std::env::args().nth(1).as_deref() == Some("relay");
    let port = if relay {
        ops::env("WS_RELAY_PORT", "8090")
    } else {
        ops::env("PORT", "8080")
    };
    let r = ops::http()
        .timeout(std::time::Duration::from_secs(3))
        .build()?
        .get(format!("http://127.0.0.1:{port}/health"))
        .send()
        .await?;
    anyhow::ensure!(
        r.status() == 200 || !relay && r.status() == 503,
        "服务尚未就绪"
    );
    Ok(())
}
