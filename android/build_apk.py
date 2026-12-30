"""Construit dist/Audora.apk sans Android Studio ni Gradle.

Etapes : ressources (aapt2) -> Java (javac) -> bytecode Android (d8) -> alignement
(zipalign) -> signature (apksigner). Outils attendus dans %LOCALAPPDATA%\\Audora-build
(JDK 17 + SDK Android en ligne de commande), ou via JAVA_HOME / ANDROID_SDK_ROOT.

La cle de signature (android/audora.keystore) est creee au premier lancement : il faut la
garder, Android refuse de mettre a jour une appli signee avec une autre cle.
"""

import glob
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BUILD = os.path.join(HERE, "build")
OUT = os.path.join(ROOT, "dist", "Audora.apk")
TOOLS = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Audora-build")
JDK = os.environ.get("JAVA_HOME") or os.path.join(TOOLS, "jdk")
SDK = os.environ.get("ANDROID_SDK_ROOT") or os.path.join(TOOLS, "android-sdk")
BUILD_TOOLS = sorted(glob.glob(os.path.join(SDK, "build-tools", "*")))[-1]
ANDROID_JAR = sorted(glob.glob(os.path.join(SDK, "platforms", "android-*", "android.jar")))[-1]
KEYSTORE = os.path.join(HERE, "audora.keystore")
KEY_ALIAS = "audora"
# Mot de passe de la cle : variable AUDORA_KEYSTORE_PASS, sinon fichier android/keystore-pass.txt
# (non publie, comme la cle elle-meme : voir .gitignore).
_PASS_FILE = os.path.join(HERE, "keystore-pass.txt")
KEY_PASS = os.environ.get("AUDORA_KEYSTORE_PASS") or (
    open(_PASS_FILE, encoding="utf-8").read().strip() if os.path.exists(_PASS_FILE) else "")
MIN_SDK, TARGET_SDK = 26, 34
VERSION_NAME = "1.6.2"

# Bibliotheques Java (telechargees une fois dans %LOCALAPPDATA%\Audora-build\libs, empreintes
# verifiees). NewPipe Extractor (GPL v3) : recherche et telechargement YouTube sur le telephone.
LIBS_DIR = os.path.join(TOOLS, "libs")
LIBS = {
    "newpipe-extractor-0.27.1.jar": ("https://jitpack.io/com/github/TeamNewPipe/NewPipeExtractor/v0.27.1/NewPipeExtractor-v0.27.1.jar",
                                     "154fd5efc333d8fdc9cc60abac12d42cd6bf49c8df2f93c5a850fd60c8d7534a"),
    "nanojson.jar": ("https://jitpack.io/com/github/TeamNewPipe/nanojson/e9d656ddb49a412a5a0a5d5ef20ca7ef09549996/"
                     "nanojson-e9d656ddb49a412a5a0a5d5ef20ca7ef09549996.jar",
                     "d495881a322b3c72e5d43284afd7d7021520028ca8b7c6ba861e3fd8d90614d5"),
    "jsoup-1.24.1.jar": ("https://repo1.maven.org/maven2/org/jsoup/jsoup/1.24.1/jsoup-1.24.1.jar",
                         "fabbb4aaf7fb5340aed0613826ecd110427999d765d8e0367cedde2950d7097c"),
    "protobuf-javalite-4.36.2.jar": ("https://repo1.maven.org/maven2/com/google/protobuf/protobuf-javalite/4.36.2/protobuf-javalite-4.36.2.jar",
                                     "8f4f93d08cb37130ecb0bc69d376d7d27c36ff04ddb1bb27430b06caa9fa062e"),
    "rhino-1.8.1.jar": ("https://repo1.maven.org/maven2/org/mozilla/rhino/1.8.1/rhino-1.8.1.jar",
                        "98a06d42bdd69da15bf9c2a7812b4cfe648ca9e64fe8baaeb502a32b0ed2c8ac"),
}
COMPILE_ONLY = {  # annotations : utiles pour compiler, pas dans l'appli
    "jsr305-3.0.2.jar": ("https://repo1.maven.org/maven2/com/google/code/findbugs/jsr305/3.0.2/jsr305-3.0.2.jar",
                         "766ad2a0783f2687962c8ad74ceecc38a28b9f72a2d085ee438b7813e928d0c7"),
}
# API Java recentes (utilisees par ces bibliotheques) rendues disponibles des Android 8.
DESUGAR = {
    "desugar_jdk_libs-2.1.5.jar": ("https://dl.google.com/dl/android/maven2/com/android/tools/desugar_jdk_libs/2.1.5/desugar_jdk_libs-2.1.5.jar",
                                   "d8044befae095781b9a80bf1faa92edc30382d75d437476784c1bf991598a976"),
    "desugar_jdk_libs_configuration-2.1.5.jar": (
        "https://dl.google.com/dl/android/maven2/com/android/tools/desugar_jdk_libs_configuration/2.1.5/"
        "desugar_jdk_libs_configuration-2.1.5.jar",
        "7bc9051b3a1ec19806311dcb6aa9b9ba7ef9c22caa6f4810da55bde285fb7770"),
}

ICON_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def run(*cmd):
    env = dict(os.environ, JAVA_HOME=JDK, PATH=os.path.join(JDK, "bin") + os.pathsep + os.environ.get("PATH", ""))
    result = subprocess.run([str(c) for c in cmd], env=env, capture_output=True, text=True)
    if result.returncode != 0:
        print(result.stdout, result.stderr, sep="\n")
        sys.exit(f"Echec : {os.path.basename(str(cmd[0]))}")
    return result.stdout


def tool(name):
    for ext in ("", ".exe", ".bat"):
        path = os.path.join(BUILD_TOOLS, name + ext)
        if os.path.exists(path):
            return path
    sys.exit(f"Outil introuvable : {name}")


def fetch_libs():
    """Chemins des bibliotheques, telechargees si besoin (empreinte verifiee)."""
    os.makedirs(LIBS_DIR, exist_ok=True)
    paths = {}
    for name, (url, sha) in {**LIBS, **COMPILE_ONLY, **DESUGAR}.items():
        path = os.path.join(LIBS_DIR, name)
        if not os.path.exists(path):
            print(f"Telechargement de {name}…")
            with urllib.request.urlopen(url, timeout=300) as response:
                data = response.read()
            with open(path + ".part", "wb") as f:
                f.write(data)
            os.replace(path + ".part", path)
        with open(path, "rb") as f:
            if hashlib.sha256(f.read()).hexdigest() != sha:
                os.remove(path)
                sys.exit(f"Empreinte incorrecte pour {name} : fichier supprime, relance la construction.")
        paths[name] = path
    return paths


def generate_icons(res_dir):
    """Icones du lanceur a partir de l'icone d'Audora (icon.ico)."""
    icon = Image.open(os.path.join(ROOT, "icon.ico"))
    icon.size = max(icon.info["sizes"])
    icon = icon.convert("RGBA")
    for density, size in ICON_SIZES.items():
        folder = os.path.join(res_dir, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)
        icon.resize((size, size), Image.LANCZOS).save(os.path.join(folder, "ic_launcher.png"))


def main():
    libs = fetch_libs()
    shutil.rmtree(BUILD, ignore_errors=True)
    gen_res, gen_java = os.path.join(BUILD, "res-gen"), os.path.join(BUILD, "gen")
    classes, dex = os.path.join(BUILD, "classes"), os.path.join(BUILD, "dex")
    for d in (gen_res, gen_java, classes, dex, os.path.dirname(OUT)):
        os.makedirs(d, exist_ok=True)

    # Assets = android/assets + le code partage avec le PC (web/shared), copie dans www/shared.
    assets = os.path.join(BUILD, "assets")
    shutil.rmtree(assets, ignore_errors=True)
    shutil.copytree(os.path.join(HERE, "assets"), assets)
    shutil.copytree(os.path.join(ROOT, "web", "shared"), os.path.join(assets, "www", "shared"))

    print("Ressources…")
    generate_icons(gen_res)
    run(tool("aapt2"), "compile", "--dir", os.path.join(HERE, "res"), "-o", os.path.join(BUILD, "res.zip"))
    run(tool("aapt2"), "compile", "--dir", gen_res, "-o", os.path.join(BUILD, "res-gen.zip"))
    base_apk = os.path.join(BUILD, "base.apk")
    version_code = int(time.time() // 60)  # toujours croissant : chaque version s'installe par-dessus la precedente
    run(tool("aapt2"), "link", "-o", base_apk, "-I", ANDROID_JAR,
        "--manifest", os.path.join(HERE, "AndroidManifest.xml"), "-A", assets,
        "--java", gen_java, "--min-sdk-version", MIN_SDK, "--target-sdk-version", TARGET_SDK,
        "--version-code", version_code, "--version-name", VERSION_NAME, "--auto-add-overlay",
        os.path.join(BUILD, "res.zip"), os.path.join(BUILD, "res-gen.zip"))

    print("Compilation Java…")
    sources = glob.glob(os.path.join(HERE, "src", "**", "*.java"), recursive=True)
    sources += glob.glob(os.path.join(gen_java, "**", "*.java"), recursive=True)
    app_libs = [libs[n] for n in LIBS]
    compile_cp = os.pathsep.join([ANDROID_JAR, *app_libs, *(libs[n] for n in COMPILE_ONLY)])
    run(os.path.join(JDK, "bin", "javac"), "-encoding", "UTF-8", "-source", "11", "-target", "11",
        "-Xlint:-options", "-cp", compile_cp, "-d", classes, *sources)

    print("Conversion pour Android (d8)…")
    desugar_json = os.path.join(BUILD, "desugar.json")
    with zipfile.ZipFile(libs["desugar_jdk_libs_configuration-2.1.5.jar"]) as z:
        with open(desugar_json, "wb") as f:
            f.write(z.read("META-INF/desugar/d8/desugar.json"))
    keep_rules = os.path.join(BUILD, "desugar-keep.txt")
    class_files = glob.glob(os.path.join(classes, "**", "*.class"), recursive=True)
    run(tool("d8"), "--release", "--min-api", MIN_SDK, "--lib", ANDROID_JAR,
        "--desugared-lib", desugar_json, "--desugared-lib-pg-conf-output", keep_rules,
        "--output", dex, *class_files, *app_libs)
    # Les API Java ajoutees, reduites a ce que l'appli utilise vraiment.
    l8_out = os.path.join(BUILD, "dex-l8")
    os.makedirs(l8_out, exist_ok=True)
    run(os.path.join(JDK, "bin", "java"), "-cp", os.path.join(BUILD_TOOLS, "lib", "d8.jar"), "com.android.tools.r8.L8",
        "--release", "--min-api", MIN_SDK, "--desugared-lib", desugar_json, "--lib", ANDROID_JAR,
        "--pg-conf", keep_rules, "--output", l8_out, libs["desugar_jdk_libs-2.1.5.jar"])

    print("Assemblage…")
    unsigned = os.path.join(BUILD, "unsigned.apk")
    shutil.copy(base_apk, unsigned)
    dex_files = sorted(glob.glob(os.path.join(dex, "classes*.dex")), key=lambda p: (len(p), p))
    dex_files += glob.glob(os.path.join(l8_out, "classes*.dex"))
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as apk:
        for i, path in enumerate(dex_files):
            apk.write(path, "classes.dex" if i == 0 else f"classes{i + 1}.dex")
        # Fichiers de donnees des bibliotheques (ex. messages de rhino), lus depuis l'appli.
        names = set(apk.namelist())
        for jar in app_libs:
            with zipfile.ZipFile(jar) as z:
                for entry in z.namelist():
                    if (entry.endswith("/") or entry.endswith(".class") or entry.startswith("META-INF/")
                            or entry.endswith(".proto") or entry in names):
                        continue
                    apk.writestr(entry, z.read(entry))
                    names.add(entry)
    aligned = os.path.join(BUILD, "aligned.apk")
    run(tool("zipalign"), "-f", "-p", "4", unsigned, aligned)

    print("Signature…")
    if not os.path.exists(KEYSTORE):
        run(os.path.join(JDK, "bin", "keytool"), "-genkeypair", "-keystore", KEYSTORE, "-alias", KEY_ALIAS,
            "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-storepass", KEY_PASS,
            "-keypass", KEY_PASS, "-dname", "CN=Audora")
    run(tool("apksigner"), "sign", "--ks", KEYSTORE, "--ks-key-alias", KEY_ALIAS,
        "--ks-pass", f"pass:{KEY_PASS}", "--key-pass", f"pass:{KEY_PASS}", "--out", OUT, aligned)
    run(tool("apksigner"), "verify", OUT)
    with open(os.path.splitext(OUT)[0] + ".json", "w", encoding="utf-8") as f:
        with open(OUT, "rb") as apk:
            digest = hashlib.sha256(apk.read()).hexdigest()
        # Lu par le PC et, publie avec l'apk sur GitHub, par le telephone (mises a jour verifiees).
        json.dump({"version_code": version_code, "version_name": VERSION_NAME, "sha256": digest}, f)
    print(f"OK : {OUT} ({os.path.getsize(OUT) // 1024} Ko, version {version_code})")


if __name__ == "__main__":
    main()
