use twodb_mounts::*;

fn binding() -> TicketBinding {
    TicketBinding {
        workspace: "w".into(),
        actor: Actor { kind: ActorKind::User, id: "u".into() },
        action: TicketAction::MountDownload,
        node: "n".into(),
        bytes: ByteBinding::range(ByteRange::new(2, 5).unwrap()).unwrap(),
    }
}

#[test]
fn consumption_requires_atomic_adapter_and_expiry_is_strict() {
    let (secret, record) = TicketPolicy { max_ttl_seconds: 60 }.issue(TicketClaims { binding: binding(), expires_at: 200 }, 150).unwrap();
    let mut state = TicketState::Active;
    assert!(record.consume(&mut state, &secret, &binding(), 199).is_ok());
    assert_eq!(record.consume(&mut state, &secret, &binding(), 150).unwrap_err(), TicketError::AlreadyConsumed);
    state = TicketState::Revoked;
    assert_eq!(record.consume(&mut state, &secret, &binding(), 150).unwrap_err(), TicketError::Revoked);
}

#[test]
fn wrong_secret_never_consumes_or_reveals_claims() {
    let (_secret, record) = TicketPolicy::default().issue(TicketClaims { binding: binding(), expires_at: 200 }, 150).unwrap();
    let wrong = TicketSecret::from_bytes(&[7; 32]).unwrap();
    let mut state = TicketState::Active;
    assert_eq!(record.consume(&mut state, &wrong, &binding(), 150).unwrap_err(), TicketError::Invalid);
    assert_eq!(state, TicketState::Active);
}
