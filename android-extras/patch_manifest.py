"""Ajoute au projet Android généré : classes Java, lien younote://, raccourcis d'icône, widget, partage, textes.

Le package Java est LU dans MainActivity.java (généré par Capacitor) au lieu d'être deviné :
les nouvelles classes sont posées au même endroit, avec le même package.
"""
import glob
import os
import re
import sys

ROOT = "android/app/src/main"
MANIFEST = f"{ROOT}/AndroidManifest.xml"
STRINGS = f"{ROOT}/res/values/strings.xml"
SHORTCUTS = f"{ROOT}/res/xml/shortcuts.xml"

acts = glob.glob(f"{ROOT}/java/**/MainActivity.java", recursive=True)
if not acts:
    sys.exit("MainActivity.java introuvable dans android/app/src/main/java")
act_path = acts[0]
m = re.search(r"^\s*package\s+([\w.]+)\s*;", open(act_path, encoding="utf-8").read(), re.M)
if not m:
    sys.exit("package introuvable dans " + act_path)
pkg = m.group(1)
pkg_dir = os.path.dirname(act_path)

gradle = open("android/app/build.gradle", encoding="utf-8").read()
g = re.search(r'applicationId\s*=?\s*"([^"]+)"', gradle)
app_id = g.group(1) if g else pkg
print(f"package Java : {pkg} | applicationId : {app_id}")

# 1) classes Java (même package que MainActivity ; MainActivity est remplacée par notre version)
for name in ("QuickNoteWidget.java", "ShareReceiverPlugin.java", "MainActivity.java"):
    src = open(f"android-extras/{name}", encoding="utf-8").read()
    src = re.sub(r"^package\s+[\w.]+\s*;", f"package {pkg};", src, count=1, flags=re.M)
    open(os.path.join(pkg_dir, name), "w", encoding="utf-8").write(src)

# 2) manifeste : lien younote://, partage, raccourcis, widget
man = open(MANIFEST, encoding="utf-8").read()
if "</activity>" not in man or "</application>" not in man:
    sys.exit("AndroidManifest.xml inattendu : </activity> ou </application> introuvable")
man = man.replace("</activity>", """    <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="younote" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />
        </activity>""", 1)
man = man.replace("</application>", f"""    <receiver android:name="{pkg}.QuickNoteWidget" android:exported="true">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_quick_info" />
        </receiver>
    </application>""", 1)
open(MANIFEST, "w", encoding="utf-8").write(man)

# 3) raccourcis d'icône : vrais noms de package / d'activité
sc = open(SHORTCUTS, encoding="utf-8").read()
sc = re.sub(r'android:targetPackage="[^"]*"', f'android:targetPackage="{app_id}"', sc)
sc = re.sub(r'android:targetClass="[^"]*"', f'android:targetClass="{pkg}.MainActivity"', sc)
open(SHORTCUTS, "w", encoding="utf-8").write(sc)

# 4) textes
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
print("Manifeste, classes Java et textes mis à jour")
