import math,urllib.parse,urllib.request,json,sys
la,lo,r=40.7580,-73.9855,700; c=math.cos(math.radians(la)); a,b=la-r/111000,la+r/111000; e,f=lo-r/(111000*c),lo+r/(111000*c); bb=f"({a},{e},{b},{f})"
q=f'[out:json][timeout:90];(way["building"]{bb};way["highway"]["highway"~"^(primary|secondary|tertiary|residential|unclassified)$"]{bb};);out body;>;out skel qt;'
for h in ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter']:
    for m in ('POST',):
        try:
            d=urllib.request.urlopen(urllib.request.Request(h,data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'generic-client/1.0'}),timeout=100).read(); j=json.loads(d)
            if len(j['elements'])>500: open('osm.json','wb').write(d); print(h,len(j['elements'])); sys.exit()
            print(h,'few')
        except Exception as x: print(h,str(x)[:120])
