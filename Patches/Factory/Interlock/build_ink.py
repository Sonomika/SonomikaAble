from pathlib import Path
HERE=Path(__file__).resolve().parent
p=(HERE/'index.html')
s=(HERE/'pre-ink.html').read_text(encoding='utf-8-sig')
a=s.index(' // Diffuse two')
b=s.index(' q.save()',a)
s=s[:a]+s[b:]
s=s[:s.index(" q.globalCompositeOperation='screen'")]+s[s.index(" q.globalAlpha=1\n q.globalCompositeOperation='source-over'"):]
s=s.replace('const glow=layer(1),diffusion=layer(1),dust','const dust')
s=s.replace('function frame(now){',(HERE/'tank.js').read_text(encoding='utf-8-sig')+'\n'+(HERE/'ink.js').read_text(encoding='utf-8-sig')+'\nfunction frame(now){')
s=s.replace(' function body(i,tilt,draw){',""" if(ink)ink(cells,close?[cells[focus][0]-.024*(dolly-.5),cells[focus][1]]:[0,0],R*zoom,p,run,dt*flowRate,b)
 function body(i,tilt,draw){""")
s=s.replace('  function skin(scale,wave){','  if(!ink){\n  g.scale(cells[i][3][0],cells[i][3][0])\n  function skin(scale,wave){').replace('  // Find a horizontal chord','  }\n  // Find a horizontal chord')
s=s.replace("const palette=['#65efdc','#ff7945','#ff435b','#d0f586','#c09aff','#65acff']","const palette=inkPalette")
app=HERE.parents[2]/'App'
styles,rest=s.split('</style>',1)
controls,visual=rest.split('<script>',1)
template=(app/'controls.html').read_text(encoding='utf8')
from html import escape
html=(template.replace('{{name}}',escape(HERE.name))
      .replace('{{styles}}',styles.removeprefix('<style>'))
      .replace('{{controls}}',controls.strip())
      .replace('{{shared}}',(app/'controls.js').read_text(encoding='utf8'))
      .replace('{{visual}}',visual.split('</script>')[0]))
p.write_text(html,encoding='utf8')
