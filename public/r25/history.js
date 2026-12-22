// A progressively enhanced price chart. The same component works in
// server HTML, streamed updates, the quick view, and the Steam explorer.
if ('customElements' in window && !customElements.get('gp-history')) {
  class PriceHistory extends HTMLElement {
    connectedCallback() {
      if (this.chart) return;
      const records = [...this.querySelectorAll('details[data-series]')];
      if (!records.length) return;
      this.records=records;
      this.chart=this.querySelector('.history-surface');
      this.chart.innerHTML=`
        <div class="history-tools">
          <select aria-label="Price history store"></select>
          <div role="group" aria-label="History period">
            <button type="button" data-range="30">30D</button>
            <button type="button" data-range="90">90D</button>
            <button type="button" data-range="0" aria-pressed="true">All</button>
          </div>
        </div>
        <div class="history-readout"><strong></strong><time></time></div>
        <div class="history-graph">
          <svg viewBox="0 0 500 132" preserveAspectRatio="none" aria-hidden="true">
            <path class="history-fill"></path>
            <path class="history-line" fill="none" vector-effect="non-scaling-stroke"></path>
          </svg>
          <i class="history-cross"></i>
          <input type="range" min="0" step="1" aria-label="Inspect recorded price">
        </div>
        <div class="history-dates"><span></span><span></span></div>
        <p class="history-empty"></p>
        <div class="history-stats"><span>Lowest<b></b></span><span>Highest<b></b></span><span>Records<b></b></span></div>`;
      this.store=this.chart.querySelector('select');
      this.slider=this.chart.querySelector('input');
      this.graph=this.chart.querySelector('.history-graph');
      for (const entry of records) this.store.add(new Option(entry.dataset.series));
      this.store.onchange=()=>this.draw();
      this.range=0;
      for(const button of this.chart.querySelectorAll('button'))button.onclick=()=>{
        this.range=Number(button.dataset.range);
        this.draw();
      };
      this.slider.oninput=()=>this.inspect(+this.slider.value);
      // Pointer position is elapsed time. Keyboard arrows move one record.
      const seek=e=>{
        const rect=this.graph.getBoundingClientRect();
        const x=500*(e.clientX-rect.left)/rect.width;
        let nearest=0;
        this.points.forEach((p,i)=>{
          if(Math.abs(p.x-x)<Math.abs(this.points[nearest].x-x))nearest=i;
        });
        this.inspect(nearest);
      };
      this.graph.onpointerdown=e=>{
        if(!e.isPrimary)return;
        e.preventDefault();
        this.slider.focus({preventScroll:true});
        this.graph.setPointerCapture(e.pointerId);
        seek(e);
      };
      this.graph.onpointermove=e=>{
        if(e.isPrimary && (e.pointerType==='mouse'||this.graph.hasPointerCapture(e.pointerId)))seek(e);
      };
      this.draw();
    }
    draw() {
      for (const b of this.chart.querySelectorAll('button'))
        b.setAttribute('aria-pressed',String(+b.dataset.range===this.range));
      const row=this.records[this.store.selectedIndex];
      for (const entry of this.records) entry.hidden=entry!==row;
      const cutoff=this.range?Date.now()-this.range*86400000:0;
      const through=+row.dataset.through||0;
      const pts=[...row.querySelectorAll('li')].reverse().map(li=>({
        t:+li.dataset.time,v:+li.dataset.amount,text:li.lastElementChild.textContent,
        date:li.firstElementChild.textContent
      })).filter(p=>p.t>=cutoff);
      if(!pts.length&&through>=cutoff&&through>0){
        const current=row.querySelector('li');
        pts.push({t:through,date:new Date(through).toISOString().slice(0,16).replace('T',' ')+' UTC',
          v:+current.dataset.amount,text:current.lastElementChild.textContent});
      }
      this.points=pts;
      const many=pts.length>1;
      const msg=this.chart.querySelector('.history-empty');
      msg.hidden=many;
      msg.textContent=pts.length?'One observation so far. The chart appears after a price change.':'No records in this period. Choose a longer range.';
      this.graph.hidden=!many;
      this.chart.querySelector('.history-dates').hidden=!many;
      this.chart.querySelector('.history-readout').hidden=!pts.length;
      this.chart.querySelector('.history-stats').hidden=!pts.length;
      if (!pts.length)return;
      const low=pts.reduce((a,b)=>a.v<=b.v?a:b), high=pts.reduce((a,b)=>a.v>=b.v?a:b);
      const values=[low.text,high.text,pts.length];
      this.chart.querySelectorAll('.history-stats b').forEach((node,i)=>node.textContent=values[i]);
      const first=pts[0],last=pts.at(-1),end=Math.max(last.t,through);
      for(const p of pts){
        p.x=first.t===end?250:5+490*(p.t-first.t)/(end-first.t);
        p.y=high.v===low.v?66:111-91*(p.v-low.v)/(high.v-low.v);
      }
      // Horizontal segments retain the previous quote until the next observation.
      const path=pts.map((p,i)=>i?'H'+p.x+' V'+p.y:'M'+p.x+' '+p.y).join(' ')+(end>last.t?' H495':'');
      this.chart.querySelector('.history-fill').setAttribute('d',path+' V132 H'+first.x+' Z');
      this.chart.querySelector('.history-line').setAttribute('d',path);
      const sameDay=first.date.slice(0,10)===new Date(end).toISOString().slice(0,10);
      const short=t=>sameDay?new Date(t).toISOString().slice(11,16)+' UTC':
        new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
      this.chart.querySelector('.history-dates span').textContent=short(first.t);
      this.chart.querySelector('.history-dates span:last-child').textContent=short(end);
      this.slider.max=pts.length-1;
      this.inspect(pts.length-1);
    }
    inspect(i) {
      const p=this.points[i];
      if(!p)return;
      this.slider.value=i;
      this.slider.setAttribute('aria-valuetext',p.text+' on '+p.date);
      this.chart.querySelector('strong').textContent=p.text;
      this.chart.querySelector('time').textContent=p.date;
      this.graph.style.setProperty('--cursor-x',p.x/5+'%');
      this.graph.style.setProperty('--cursor-y',p.y/1.32+'%');
    }
  }
  customElements.define('gp-history',PriceHistory);
}
