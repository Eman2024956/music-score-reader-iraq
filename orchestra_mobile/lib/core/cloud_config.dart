/// The Firebase project behind "My orchestra" (lib/core/cloud.dart).
///
/// The key only names the project; it is no secret. What anyone may read or change is decided by firebase/database.rules.json.
/// The tests replace these addresses with the local emulators (--dart-define).
library;

const cloudKey = String.fromEnvironment('CLOUD_KEY', defaultValue: 'AIzaSyAGll9WLQop-d91tnyjT0JoUeuaHgxhFfc');
const cloudDatabase = String.fromEnvironment(
  'CLOUD_DATABASE',
  defaultValue: 'https://maestro-desk-eu-default-rtdb.europe-west1.firebasedatabase.app',
);
const cloudSignUp = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp';
const cloudRefresh = 'https://securetoken.googleapis.com/v1/token';

/// The privacy policy, with the deletion of an account (firebase/web/).
const privacyPage = 'https://maestro-desk-eu.web.app/';
