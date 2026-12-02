# Outils de développement

Pour tester Audora sans toucher à l'Audora installé ni à tes données :

- `python devtools/test_instance.py` : lance une copie d'Audora (port 47940) sur une **copie** de la
  bibliothèque, avec ses propres réglages et données dans `devtools/testdata/` (non publié).
  Le débogage WebView2 est ouvert sur le port 9223.
- `python devtools/cdp.py "<code JS>"` : exécute du JavaScript dans cette copie (ou `--mini` pour le mini-lecteur).
- `python devtools/grab.py capture.png [test]` : capture de la fenêtre (de la copie avec `test`).
- `python devtools/stop.py` : arrête la copie.
