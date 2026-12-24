//! Connections that a plugin opens itself.
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use twodb_kernel::Kernel;
use twodb_sdk::{Scope, prelude::*};
use twodb_sdk_test::user;

mod mail_api {
    use twodb_contract::prelude::*;
    contract!("mail", methods = [Greet]);
    #[method("mail.greet", public)]
    pub struct Greet {
        pub host: String,
        pub port: u16,
    }
    impl Returns for Greet {
        type Output = String;
        type Error = Error;
    }
}
use mail_api::*;

twodb_sdk::plugin!(Mail, inline = "id = 'mail'\nversion = '0.1.0'\ncapabilities = ['net.connect']\nscope.spaces = 'none'");
impl Plugin for Mail {
    fn register(r: &mut Registrar<Self>) {
        r.method(greet);
    }
}
async fn greet(cx: Cx<Mail>, g: Greet) -> Result<String> {
    let mut stream = cx.connect().plain(&g.host, g.port).await?;
    let mut hello = [0; 5];
    stream.read_exact(&mut hello).await.map_err(Error::internal)?;
    Ok(String::from_utf8_lossy(&hello).into())
}

#[tokio::test]
async fn the_own_network_has_to_be_allowed() {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = server.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = server.accept().await {
            s.write_all(b"hello").await.unwrap();
        }
    });
    for (allowed, wanted) in [(vec![], Err("address.private")), (vec!["127.0.0.1".to_string()], Ok("hello"))] {
        let folder = tempfile::tempdir().unwrap();
        let k = Kernel::server().plugin::<Mail>().private_hosts(allowed).start(folder.path()).unwrap();
        let workspace = k.workspaces().create("Test", user("asha")).await.unwrap().id();
        let scope = Scope { workspace, user: Some(user("asha")), spaces: vec![], trace: Id::new() };
        let reply = k.call_inside(scope, Greet { host: "127.0.0.1".into(), port }).await.map_err(|e| Error::from(e).code);
        assert_eq!(reply.as_deref().map_err(|e| &**e), wanted);
    }
}
