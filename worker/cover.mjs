// A last resort when both the store image and the backend cover are missing.
// Seed the landscape with the catalogue title. No remote asset or user text
// is embedded in the SVG, and the accessible title stays in the surrounding card.
export function fallbackArt(title) {
  let seed=0;
  for(const c of String(title))seed=(Math.imul(seed,31)+c.charCodeAt(0))>>>0;
  const hue=[156,179,202,225,259,280,305,337,7,20][seed%10];
  const sun=170+(seed%280);
  let hills='';
  for(let i=0;i<4;i++){
    let path='M0 340';
    for(let x=0;x<=600;x+=25){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const y=145+i*42+Math.round(66*seed/4294967296-Math.abs(x-sun)*.23);
      path+='L'+x+' '+y;
    }
    hills+='<path d="'+path+'V340Z" fill="hsl('+(hue+20+i*9)+',48%,'+(42-i*11)+'%)"/>';
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 338">'+
    '<defs><radialGradient id="sky" cx="'+sun/600+'" cy=".45" r=".68">'+
      '<stop stop-color="hsl('+hue+',97%,84%)"/><stop offset=".45" stop-color="hsl('+(hue+15)+',63%,39%)"/>'+
      '<stop offset="1" stop-color="#09131f"/></radialGradient></defs>'+
    '<rect width="600" height="338" fill="url(#sky)"/>'+
    '<g transform="translate('+sun+' 160)" fill="#f8ffff"><circle r="69" opacity=".75"/>'+
      '<circle r="84" fill="none" stroke="#fff" stroke-opacity=".45"/>'+
      '<circle r="112" fill="none" stroke="#fff" stroke-opacity=".25"/></g>'+hills+'</svg>';
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}
