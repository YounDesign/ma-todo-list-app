"""Ajoute au projet Android généré : lien youndesign://, raccourcis d'icône, widget, textes."""
import sys

MANIFEST = "android/app/src/main/AndroidManifest.xml"
STRINGS = "android/app/src/main/res/values/strings.xml"

m = open(MANIFEST, encoding="utf-8").read()
if "</activity>" not in m or "</application>" not in m:
    sys.exit("AndroidManifest.xml inattendu : </activity> ou </application> introuvable")

m = m.replace("</activity>", """    <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="youndesign" />
            </intent-filter>
            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />
        </activity>""", 1)
m = m.replace("</application>", """    <receiver android:name="fr.youndesign.pkm.QuickNoteWidget" android:exported="true">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_quick_info" />
        </receiver>
    </application>""", 1)
open(MANIFEST, "w", encoding="utf-8").write(m)

s = open(STRINGS, encoding="utf-8").read()
if "</resources>" not in s:
    sys.exit("strings.xml inattendu")
s = s.replace("</resources>", """    <string name="sc_note">Note rapide</string>
    <string name="sc_note_long">Noter une idée</string>
    <string name="sc_journal">Journal</string>
    <string name="sc_journal_long">Journal du soir</string>
    <string name="sc_morning">Check-up matin</string>
    <string name="sc_morning_long">Check-up du matin</string>
</resources>""", 1)
open(STRINGS, "w", encoding="utf-8").write(s)
print("Manifest et textes mis à jour")
