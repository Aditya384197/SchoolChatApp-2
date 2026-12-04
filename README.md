# School Chat — Duo Edition (v2.0)

School Chat is now configured as a private, one-to-one messenger for **exactly two approved Firebase accounts**. This is the next version of the existing SchoolChatApp-2 project; it does not create a separate app or Firebase project.

## Included in the Duo edition

- Firebase email/password sign-in.
- One owner account and one partner account.
- Owner-generated, one-time invite code with a 24-hour expiry.
- One private conversation only; public user discovery and contact search are removed from the main app.
- Live text messages, delivery/read receipts, typing indicator and online/last-seen presence.
- Existing profile name/photo/avatar, app lock and optional locked-message feature.
- Existing WebRTC voice calling and local foreground notifications.
- Existing Android Capacitor app and GitHub Actions APK build.

## Important privacy notes

- The new Realtime Database rules limit normal app access to the owner and the single invited partner. They also deny access to the old `adminMirror` transcript path. Historical `adminMirror` data is not automatically erased; remove that old node manually in Firebase Console if you want to purge those legacy copies.
- **Deploy the updated `database.rules.json` before using this version.** Updating the repository does not automatically update Firebase Console rules. The v2 app checks `config/securityVersion`; only the owner can set `duo-v2` after the new rules are active, and the chat stays locked until that check succeeds.
- New attachments are encrypted on-device with AES-GCM before being uploaded to the existing anonymous Catbox host. The shared 256-bit media key is readable only by the two members under the new database rules. This protects the file from someone who only obtains the Catbox URL, but it is **not E2EE** because the key is stored in Realtime Database and the Firebase project owner can access it. Catbox still sees upload timing/size, and the encrypted object cannot be remotely deleted by this app. Older uploads from previous versions were not encrypted and remain public-by-URL.
- Voice calling currently uses public STUN servers only. Some mobile networks may need a TURN relay; call success must be checked between two real devices.
- Notifications are local while the app is running. Reliable notifications after the app is force-stopped still need a push-notification backend.
- The optional Privacy Password / locked-message system remains separate. Ordinary text messages are not end-to-end encrypted. New media is encrypted at rest on the client with a shared key protected by the two-member database rules.

## First-time setup

1. In Firebase Authentication, enable Email/Password.
2. Confirm the existing project is `schoolchatapp-2cc47`.
3. Open Realtime Database → Rules, paste the current repository's `database.rules.json`, and publish it.
4. Keep the owner email configured in `src/adminAccess.js`. The owner signs in with that account.
5. From the owner account, create a partner invite and send the code privately. The partner creates an account using that invite.
6. Test message sending, media limitations and calls on two physical Android devices.

The current rules keep a pre-existing owner UID if one is already saved. If no owner UID exists, only the pre-authorized owner email can claim the owner slot.

## Build

GitHub Actions workflow: [Build School Chat APK](.github/workflows/build.yml)

A successful run creates the `school-chat-debug-apk` artifact. It is a debug APK for installation/testing, not a signed Play Store release.

## Android

- Capacitor 7
- Android 10+ (API 29+) intended
- Package: `com.aditya.schoolchat`
- Build target: debug APK


## Testing branch — refreshed Duo messenger (v2.3)

The `testing` branch builds the Firebase-backed two-person messenger in a separate `school-chat-testing-apk` artifact. The production `main` branch is not modified by testing-branch work.

- Settings: editable profile name and camera/gallery photo crop, multiple colour themes, language, opt-in Android notification permission, disappearing-message choices and logout.
- Chat: real one-to-one messages, delivery/read ticks, message information, edit and delete actions, image/audio attachments, voice notes and WebRTC voice call.
- Disappearing messages are stored per message at send time. Expiration is processed when either app is connected and reconciled again when a participant next opens the chat. This client-only build cannot guarantee server-side expiry while both apps are offline.
- Notifications request Android permission only after the user enables them. Local notifications can appear while the app has a live Firebase connection; notifications after force-stop/background suspension still require a deployed FCM push backend.

**Before installing/testing:** publish the updated `database.rules.json` to Firebase Realtime Database Rules. Repository changes do not deploy Firebase security rules automatically. Test with both approved accounts on two physical Android devices; verify message receipts, media, call quality, permissions and navigation/keyboard insets on-device.

Pushes to `testing` build the testing APK. The production `main` branch remains separate.
