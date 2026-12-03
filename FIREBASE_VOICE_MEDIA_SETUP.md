# School Chat Duo — Firebase and device setup

This is an update of the existing SchoolChatApp-2 repository. The app is restricted to an owner and one invited partner.

## Required Firebase services

- Firebase Authentication: Email/Password
- Firebase Realtime Database: existing `schoolchatapp-2cc47` database
- Existing Android/Capacitor app registration

## Publish the security rules first

1. Open Firebase Console → Realtime Database → Rules.
2. Replace the current rules with the complete contents of `database.rules.json` from this repository.
3. Publish the rules.
4. Do not install/use the Duo APK against the old broad multi-user rules. The v2 app checks `config/securityVersion`; after the new rules are live, the owner will write the fixed `duo-v2` marker automatically. The app will block chat until that marker can be verified.

The new rules use `config/adminUid` and `config/partnerUid` as the only two membership slots. If `config/adminUid` already contains the original owner UID, it remains in place. The old admin transcript path is denied to app clients, but historical `adminMirror` copies are not automatically deleted; remove that node manually in Firebase Console to purge them. Existing multi-user contacts/status data is no longer shown by the Duo home screen.

## Pair the two accounts

1. The owner signs in using the email configured in `src/adminAccess.js`.
2. If no owner UID exists yet, the pre-authorized email can claim the empty owner slot.
3. The owner creates a one-time invite code. It expires after 24 hours.
4. The partner installs the app, creates an account and enters that invite code.
5. The database accepts only one partner UID. Additional accounts cannot join through this flow.

Do not share the invite code publicly. Treat it like a short-lived account invitation.

## Existing chat and calling features

- Live text chat is stored in Realtime Database under the single deterministic chat path.
- Delivery and seen receipts update the original message; the receiver cannot rewrite its sender or message content.
- Voice calls use WebRTC with Firebase Realtime Database signaling.
- The current ICE configuration is STUN-only. Some mobile-carrier/NAT combinations will require a TURN service before calls can be considered reliable.
- Local notifications work while the app process is active. A reliable incoming-call alert after force-stop/termination requires a push backend.

## Attachment privacy

New image, video, audio and file attachments are encrypted on the device with AES-256-GCM before upload. The app creates a random 256-bit media key and stores it at `config/mediaKey`. The current Realtime Database rules allow only the two paired member UIDs to read it, and only allow the first creation (no client-side replacement). Each attachment stores its random 96-bit IV in the corresponding chat message as `mediaIv`. Catbox receives only ciphertext; the app downloads and decrypts it inside the chat UI.

This is an at-rest / public-link protection layer, **not End-to-End Encryption**: the media key is held in the Firebase Realtime Database, so the Firebase project owner or anyone with database-owner access can access it. Catbox can still observe upload timing and encrypted file size. Anonymous Catbox objects cannot be remotely deleted by this app. Older uploads from School Chat 1.5 and earlier were not encrypted and remain public-by-URL; do not treat them as private.

The optional Privacy Password / locked-message feature continues to use its separate ECDH/AES-GCM scheme. Ordinary text messages are not E2EE. Instagram Reel sharing sends a link; it does not download or rehost the Reel.

## Verify on two real Android devices

- Owner login and partner invite redemption.
- A third unrelated Firebase account cannot read the private user/chat paths.
- Text messages, typing, online presence, receipts and reconnect behavior.
- Microphone permission, call accept/decline, mute, speaker and Bluetooth routing.
- Incoming call behavior when app is backgrounded and when force-stopped.
- Attachment URL exposure is understood before sharing anything sensitive.
