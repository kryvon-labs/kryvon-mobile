use super::*;

const WEB_BACKUP: &str = include_str!("../tests/fixtures/web-wallet.json");
const PASSWORD: &str = "Kryvon 🧊 portable test";

#[test]
fn opens_web_wallet_with_its_original_key() {
    let sqisign = Sqisign::new();
    let (wallet, key) = Wallet::open(WEB_BACKUP, PASSWORD, &sqisign).unwrap();
    wallet.validate_key(&key, &sqisign).unwrap();
    assert!(wallet.address.starts_with("kry1q"));
    assert_eq!(
        wallet.public_key,
        hex_string(sqisign.public_key_from_private(&key))
    );
    assert!(Wallet::open(WEB_BACKUP, "incorrect password", &sqisign).is_err());

    let mut changed: Value = serde_json::from_str(WEB_BACKUP).unwrap();
    changed["createdAt"] = json!("2026-11-01T00:00:00.000Z");
    assert!(Wallet::open(&changed.to_string(), PASSWORD, &sqisign).is_err());
}

#[test]
fn creates_version_one_backup_with_web_encryption_parameters() {
    let wallet = handle(Request::Create {
        password: PASSWORD.into(),
        created_at: "2026-12-08T00:00:00.000Z".into(),
    })
    .unwrap();
    assert_eq!(wallet["format"], "kryvon-wallet");
    assert_eq!(wallet["version"], 1);
    assert_eq!(wallet["crypto"]["algorithm"], "AES-GCM");
    assert_eq!(wallet["crypto"]["keyLength"], 256);
    assert_eq!(wallet["crypto"]["tagLength"], 128);
    assert_eq!(wallet["crypto"]["kdf"]["iterations"], 600_000);
    assert_eq!(wallet["crypto"]["kdf"]["hash"], "SHA-256");
    let imported = handle(Request::Unlock {
        password: PASSWORD.into(),
        text: wallet.to_string(),
    })
    .unwrap();
    assert_eq!(imported, wallet);
}

#[test]
fn changes_the_password_of_an_existing_web_backup() {
    let new_password = "new 🧊 portable password";
    let request = json!({
        "method": "changePassword",
        "password": PASSWORD,
        "newPassword": new_password,
        "text": WEB_BACKUP,
    });
    let changed = process(request.to_string().as_bytes()).unwrap();
    let before: Value = serde_json::from_str(WEB_BACKUP).unwrap();
    for field in [
        "address",
        "publicKey",
        "createdAt",
        "addressFormat",
        "version",
    ] {
        assert_eq!(changed[field], before[field]);
    }
    assert_eq!(
        changed["crypto"]["kdf"]["iterations"],
        before["crypto"]["kdf"]["iterations"]
    );
    assert_ne!(
        changed["crypto"]["kdf"]["salt"],
        before["crypto"]["kdf"]["salt"]
    );
    assert_ne!(changed["crypto"]["iv"], before["crypto"]["iv"]);
    assert_ne!(
        changed["crypto"]["ciphertext"],
        before["crypto"]["ciphertext"]
    );
    let text = changed.to_string();
    let sqisign = Sqisign::new();
    assert!(Wallet::open(&text, PASSWORD, &sqisign).is_err());
    let (wallet, key) = Wallet::open(&text, new_password, &sqisign).unwrap();
    wallet.validate_key(&key, &sqisign).unwrap();
    let mut incorrect = request;
    incorrect["password"] = json!("incorrect current password");
    assert!(process(incorrect.to_string().as_bytes()).is_err());
}

#[test]
fn signs_web_context_and_returns_the_consensus_transaction_id() {
    let vectors = include_str!("../tests/fixtures/signing-context.txt");
    let field = |name| {
        vectors
            .lines()
            .filter_map(|line| line.split_once(" = "))
            .find_map(|(key, value)| (key == name).then_some(value))
            .unwrap()
    };
    let context = field("signing_context");
    // The independent vector has three narrow inputs and one output, followed by witnesses.
    let body = &field("transaction")[..(3 + 3 * 33 + 40) * 2];
    let result = handle(Request::Sign {
        password: PASSWORD.into(),
        text: WEB_BACKUP.into(),
        context: format!("0x{context}"),
        body: format!("0x{body}"),
    })
    .unwrap();
    assert_eq!(result["txid"], format!("0x{}", field("txid")));
    let digest = hex::decode(field("digest")).unwrap();
    let signature = decode(result["signature"].as_str().unwrap(), 200).unwrap();
    let public = decode(result["publicKey"].as_str().unwrap(), 83).unwrap();
    assert!(Sqisign::new().verify(&digest, &signature, &public).unwrap());
}

#[test]
fn signs_web_wallet_message_format_and_rejects_changed_text() {
    let message = "سلام 👋\r\n";
    assert_eq!(
        message_payload(message).unwrap(),
        "KRYVON-MESSAGE-SQISIGN-V1\0سلام 👋\r\n".as_bytes()
    );
    let result = process(
        json!({
            "method": "signMessage",
            "password": PASSWORD,
            "text": WEB_BACKUP,
            "message": message,
        })
        .to_string()
        .as_bytes(),
    )
    .unwrap();
    let mut verify = json!({
        "method": "verifyMessage",
        "message": message,
        "signature": result["signature"],
        "publicKey": result["publicKey"],
    });
    assert_eq!(process(verify.to_string().as_bytes()).unwrap(), true);
    verify["message"] = json!(message.trim_end());
    assert_eq!(process(verify.to_string().as_bytes()).unwrap(), false);
    assert!(message_payload(&"😀".repeat(MAX_MESSAGE_BYTES / 4 + 1)).is_err());
}
