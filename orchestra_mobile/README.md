# Maestro Desk (Flutter)

The functions of `demo/orchestra` (`orchestra.html`) as an app for phones, tablets and iPad. It works alone: scores, marks and the
programme are kept on the device.

"My orchestra" in the menu shares scores, marks and instructions with all members over the internet, through Firebase Realtime Database
(project `maestro-desk-eu`, `lib/core/cloud.dart`, rules in `firebase/database.rules.json`). The maestro manages the members.

    flutter run
    flutter test
    node tool/from_web.mjs     # after changing demo/orchestra/i18n.js or glyphs.js

The maestro has an account (email and password); members join with the invite code only. Anyone else is a visitor, who can only look at a
sample score (`Desk.locked`). The privacy policy and account deletion page is `firebase/web/`. The full guide is `GUIDE_AR.md`.
