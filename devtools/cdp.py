"""Execute du JavaScript dans la copie de test d'Audora (debogage WebView2, port 9223)."""
import json
import io
import sys
import time
import urllib.request

import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

mini = "--mini" in sys.argv
args = [a for a in sys.argv[1:] if a != "--mini"]
for _ in range(60):
    try:
        targets = json.load(urllib.request.urlopen("http://127.0.0.1:9223/json", timeout=2))
        page = next(t for t in targets if t["type"] == "page" and "127.0.0.1" in t["url"]
                    and t["url"].endswith("mini.html") == mini)
        break
    except Exception:
        time.sleep(1)
else:
    sys.exit("copie de test introuvable")
ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=400, suppress_origin=True)
ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
    "expression": args[0] if args else sys.stdin.read(), "awaitPromise": True, "returnByValue": True}}))
while True:
    msg = json.loads(ws.recv())
    if msg.get("id") == 1:
        res = msg["result"]
        if "exceptionDetails" in res:
            print("EXC", json.dumps(res["exceptionDetails"])[:800])
        else:
            print(json.dumps(res["result"].get("value"), ensure_ascii=False)[:3000])
        break
