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
4. Do not install/use the Duo APK against the old broad multi-user rules.

The new rules use `config/adminUid` and `config/partnerUid` as the only two membership slots. If `config/adminUid` already contains the original owner UID, it remains in place. The old admin transcript path is denied. Existing multi-user contacts/status data is no longer shown by the Duo home screen.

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

## Attachment privacy warning

The current `src/lib/media.js` still uploads files through the existing anonymous Catbox bridge. Those objects are public-by-URL; possession of the URL may be sufficient to view them, and anonymous uploads cannot be deleted by this app. This is **not suitable for sensitive private media**. The database rules protect the message record, but cannot make a third-party public file URL private.

Until private authenticated media storage is implemented and tested, use only non-sensitive attachments or share Instagram Reel URLs as ordinary chat text. Instagram link sharing should not be treated as downloading/rehosting the Reel.

## Encryption

The existing optional Privacy Password / locked-message feature is retained. Ordinary text messages and ordinary uploaded media are not end-to-end encrypted. Do not describe the standard chat as E2EE.

## Verify on two real Android devices

- Owner login and partner invite redemption.
- A third unrelated Firebase account cannot read the private user/chat paths.
- Text messages, typing, online presence, receipts and reconnect behavior.
- Microphone permission, call accept/decline, mute, speaker and Bluetooth routing.
- Incoming call behavior when app is backgrounded and when force-stopped.
- Attachment URL exposure is understood before sharing anything sensitive.
