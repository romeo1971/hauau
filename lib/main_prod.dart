import 'firebase_options_hauau_prod.dart';
import 'main.dart' show bootstrapHauauApp;

Future<void> main() async {
  await bootstrapHauauApp(
    firebaseOptions: DefaultFirebaseOptions.currentPlatform,
  );
}
