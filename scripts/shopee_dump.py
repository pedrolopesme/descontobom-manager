#!/usr/bin/env python3
"""Lista todos os campos de ProductOfferV2 via introspecção e consulta o item com todos eles. Uso: python3 scripts/shopee_dump.py [itemId]"""
import json, time, hashlib, sys, urllib.request, urllib.error, pathlib

item = sys.argv[1] if len(sys.argv) > 1 else "58270475390"
cfg = json.loads((pathlib.Path(__file__).parent.parent / "android/app/src/main/assets/shopee.json").read_text())

def gql(q):
    payload = json.dumps({"query": q}, separators=(",", ":"))
    ts = str(int(time.time()))
    sig = hashlib.sha256((cfg["app_key"] + ts + payload + cfg["app_secret"]).encode()).hexdigest()
    req = urllib.request.Request(cfg["endpoint"], data=payload.encode(), headers={
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={cfg['app_key']}, Signature={sig}, Timestamp={ts}"})
    try:
        return json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
    except urllib.error.HTTPError as e:
        return {"http_error": e.code, "body": e.read().decode()[:500]}

def type_fields(name):
    r = gql('{ __type(name:"%s"){ fields { name type { kind name ofType { kind name ofType { kind name } } } } } }' % name)
    t = (r.get("data") or {}).get("__type")
    return r, (t or {}).get("fields")

def leaf(t):
    while t.get("ofType"): t = t["ofType"]
    return t["kind"], t["name"]

r, fields = type_fields("ProductOfferV2")
if not fields:
    print("Introspecção indisponível:", json.dumps(r)[:500])
    r2 = gql("{ __schema { queryType { fields { name type { name ofType { name } } } } } }")
    print(json.dumps(r2)[:1500])
    sys.exit(1)

scalars = [f["name"] for f in fields if leaf(f["type"])[0] in ("SCALAR", "ENUM")]
objs = [(f["name"], leaf(f["type"])[1]) for f in fields if leaf(f["type"])[0] not in ("SCALAR", "ENUM")]
print("Campos de ProductOfferV2:", ", ".join(f["name"] for f in fields))
print("Objetos:", objs)

sel = " ".join(scalars)
for n, tn in objs:
    _, sub = type_fields(tn)
    if sub:
        s = " ".join(x["name"] for x in sub if leaf(x["type"])[0] in ("SCALAR", "ENUM"))
        sel += f" {n} {{ {s} }}"
res = gql("{ productOfferV2(itemId:%s){ nodes { %s } } }" % (item, sel))
print("\n== Resposta completa")
node = ((res.get("data") or {}).get("productOfferV2") or {}).get("nodes")
print(json.dumps(node[0] if node else res, indent=2, ensure_ascii=False))
