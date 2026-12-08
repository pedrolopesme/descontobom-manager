#!/usr/bin/env python3
"""Consulta productOfferV2 de um item e mostra os campos de preço. Uso: python3 scripts/shopee_probe.py [itemId]"""
import json, time, hashlib, sys, urllib.request, urllib.error, pathlib

item = sys.argv[1] if len(sys.argv) > 1 else "58270475390"
cfg = json.loads((pathlib.Path(__file__).parent.parent / "android/app/src/main/assets/shopee.json").read_text())

def call(fields):
    q = "{ productOfferV2(itemId:%s){ nodes { %s } } }" % (item, fields)
    payload = json.dumps({"query": q}, separators=(",", ":"))
    ts = str(int(time.time()))
    sig = hashlib.sha256((cfg["app_key"] + ts + payload + cfg["app_secret"]).encode()).hexdigest()
    req = urllib.request.Request(cfg["endpoint"], data=payload.encode(), headers={
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={cfg['app_key']}, Signature={sig}, Timestamp={ts}"})
    try:
        return urllib.request.urlopen(req, timeout=20).read().decode()
    except urllib.error.HTTPError as e:
        return f"HTTP {e.code}: {e.read().decode()[:500]}"

print("== campos que o app usa hoje + price/priceMax")
print(call("productName itemId price priceMin priceMax priceDiscountRate"))
print("== só os extras (se o de cima falhar, algum campo não existe)")
for f in ["price", "priceMax", "sales", "commissionRate"]:
    print(f, "->", call(f"itemId {f}")[:300])
