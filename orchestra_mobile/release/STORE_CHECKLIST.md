# Maestro Desk 1.5.0 (build 6): store checklist

| File | Use |
|---|---|
| `MaestroDesk-v1.5.0-6-release.aab` | **Not built yet:** `flutter build appbundle --release`. Upload this to Google Play (new apps must be a bundle, not an APK) |
| `MaestroDesk-v1.5.0-6-release.apk` | Install directly on a phone or tablet |
| `store/icon-512.png`, `store/feature-graphic-1024x500.png` | Google Play listing pictures |

## Signing key: back it up

`android/maestro-desk-upload.jks` and `android/key.properties` (passwords). Copy both to a safe place outside this computer and
never share them. Every update must be signed with this key. Keep Play App Signing on: then Google can reset a lost upload key.

SHA-256: `12:07:5F:30:99:03:80:64:34:16:91:11:A6:2E:F6:47:8A:46:ED:6B:44:1B:61:C5:B0:3D:83:C8:70:E4:FE:D0`

## Permissions

| Platform | Permission | Why |
|---|---|---|
| Android | `INTERNET` | "My orchestra" (Firebase) |
| Android | `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | Added by AndroidX, internal to the app, users never see it |
| iOS | Photo library text | The file picker library contains photo code, so Apple's scan may ask for the text. The app only opens PDFs and never asks |

No camera, microphone, location, contacts, storage, notification, advertising or tracking permission. PDFs come through the system file
picker. All connections are encrypted (https); plain http is switched off.

## Answers for the forms

**Changed in 1.1.0: "My orchestra" stores data in your Firebase project, so the answer is no longer "no data collected".**

- Data safety (Google) and App Privacy (Apple): collected, required (since 1.3.0 the app opens only after signing in or joining), for app functionality, linked to the user, not used for tracking:
  name, email address (only the maestro's account), user ID (a random Firebase one), other user content (shared PDFs, marks, instructions). Encrypted in transit: yes. Shared with
  third parties: no (Google Firebase is the processor), but members of the same orchestra see it. "My scores" stays on the device.
- Privacy policy address: `https://maestro-desk-eu.web.app/`. Account deletion address: `https://maestro-desk-eu.web.app/#delete`.
  Published on 25 December 2026. In the app: My orchestra → I am the maestro → Delete the account.
- Data deletion: the founder deletes an orchestra with everything in it in the app. A member who leaves is removed from the member list,
  but shared marks (with the name) and the anonymous sign-in record remain until asked for on the page.
- The page promises a reply within 30 days. Requests arrive under `deletionRequests` in the database, without a notification: look weekly.
- Members share files with each other: both stores have rules for user content. Give a contact for copyright and abuse reports.
- Ads: no. Account: email and password for the maestro; members need none, only an invite code.
- App review (both stores): give the reviewers a test maestro account and an invite code of a test orchestra.
- Encryption (Apple): no non-exempt encryption (already set in Info.plist).

- **Apple, risk:** guideline 5.1.1(v) says an app without significant account-based features must let people use it without a login. "My scores"
  works on the device alone, so a reviewer may object that it is locked. Explain in the review notes that the app is made for orchestras
  and that visitors can look around. If Apple still refuses, `Desk.unlocked` in `lib/core/desk.dart` is the one place that decides it.

## Firebase

- Project `maestro-desk-eu`, free Spark plan, no billing: 1 GB stored, 10 GB download a month, 100 devices at once, for all users together.
  Beyond that sharing stops until the next month or an upgrade. Watch it: https://console.firebase.google.com/project/maestro-desk-eu/usage
- After changing the privacy page or the rules, publish them again: `firebase deploy --only database,hosting --project maestro-desk-eu`.
- The key in `lib/core/cloud_config.dart` is a public app identifier, not a secret. The rules in `firebase/database.rules.json` protect
  the data; run the emulator test at the top of `test/cloud_test.dart` before deploying a change to them.
- Project `maestro-desk-orchestra` is empty, locked and unused (its database was created in the wrong region). It can be deleted.

## You still have to provide

- A support contact (both stores). Read the privacy policy once yourself: it speaks in your name.
- Store descriptions and screenshots, content rating, target audience.
- Developer accounts. A new personal Google Play account must first run a closed test (see Play Console for the current rule).
- iOS: an Apple Distribution certificate for team 37XS6HHVND, then `flutter build ipa` and upload with Xcode or Transporter.
- Check before the first upload, because they can never change afterwards: `com.musicscorestudio.orchestra_mobile` (Android) and
  `com.musicscorestudio.orchestraMobile` (iOS).

## Next version

Raise `version:` in `pubspec.yaml` (for example `1.3.1+5`), then `flutter build appbundle --release` and `flutter build apk --release`.
Pictures: `python3 tool/brand/make.py`.
