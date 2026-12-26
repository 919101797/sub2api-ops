#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    ops::gateway::serve().await
}
