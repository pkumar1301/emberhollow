const CampaignView = (() => {
  const names={town:'Town Center',economy:'Economy',army:'Army',dragon:'Guardian',altar:'Altar',threat:'Valley watch',
    encounters:'Encounters',journal:'Journal',records:'Battle reports',checkpoints:'Checkpoints'};
  const fmtCampaign = n => Number.isFinite(n)?Number(n.toFixed(1)).toString():'—';
  const b=(verb,key,label,disabled=false)=>button(`campaign:${verb}:${key}`,label,disabled);
  const card=(label,content)=>`<section class="campaign-card"><h3>${label}</h3>${content}</section>`;
  const count=(title,value)=>row(title,typeof value==='number'?fmtCampaign(value):value);
  const due=(c,kind,key)=>c.queue.find(o=>o.kind===kind&&o.key===key)?.day;
  const queuedText=(c,kind,key)=>due(c,kind,key)?`<small>Ready on Day ${due(c,kind,key)}</small>`:'';
  const money=cost=>Campaign.labelCost(cost);
  const disabled=c=>!Campaign.active(c);
  const panels={
    town(c){
      const requirements=Campaign.requirements(c);
      const next=due(c,'advance','hall');
      const advancing=requirements.length?card(`Advance to Level ${c.level+1}`,next?count('Completes',`Day ${next}`):
        `<ul class="campaign-requirements">${requirements.map(([label,met])=>`<li>${met?'Ready':'Needed'} · ${label}</li>`).join('')}</ul>`
        +(c.level===3?`<p>Reaching Level 4 starts the 48-day invasion countdown. Review the defense before committing.</p>${count('Current army power',Campaign.armyPower(c))}`:'')
        +b('advance','',`Confirm Level ${c.level+1} advancement`,!Campaign.canAdvance(c))):'';
      return count('Village',escapeText(village.villageName))+count('Village level',c.level)+count('Town Center health',c.buildings.hall.health)
        +count('Residents / beds',`${c.residents} / ${Campaign.beds(c)}`)+count('Available workers',Campaign.free(c))
        +b('recruit','homes','Recruit resident · 6 provisions · 3 timber',!Campaign.canRecruit(c))+queuedText(c,'recruit','homes')
        +advancing+card('Construction', ['hall','homes','granary','warehouse'].map(key=>build(c,key)).join(''))+b('pane','checkpoints','View checkpoints');
    },
    economy(c){
      const store=Object.keys(Campaign.resources).filter(k=>['grain','food','timber','stone','livestock','herbs','salve'].includes(k)||c.level>=3);
      return card('Stocks',store.map(k=>count(Campaign.resources[k],`${fmtCampaign(c.stock[k])} / ${Campaign.storage(c,k)}`)).join('')
        +count('Daily provisions required',Campaign.rations(c))+count('Consecutive missed ration days',c.shortage))
        +Object.entries(Campaign.jobs).filter(([,j])=>j[1]<=c.level).map(([key,[label,,site,,rate]])=>{
          const level=Campaign.levelOf(c,site);
          const cap=(key==='farmers'?3:2)+Math.max(0,level-1)*2;
          return card(Campaign.buildings[site][0],count(label,`${c.jobs[key]} / ${cap}`)
            +count('Output per worker before inputs or damage',rate)
            +`<div class="actions">${b('unassign',key,`Unassign ${label.toLowerCase()}`,!c.jobs[key]||disabled(c))}
              ${b('assign',key,`Assign ${label.toLowerCase()}`,!level||!Campaign.free(c)||c.jobs[key]>=cap||disabled(c))}</div>`
            +build(c,site,false));
        }).join('');
    },
    army(c){
      return count('Garrison used / capacity',`${Campaign.militaryLoad(c)} / ${Campaign.garrison(c)}`)
        +count('Army power',Campaign.armyPower(c))+count('Army power against a dragon',Campaign.armyPower(c,true))
        +Object.entries(Campaign.troopTypes).filter(([,t])=>t[1]<=c.level).map(([key,[label,,site,cost,days]])=>{
          const units=c.army[key],gear=c.gear[key];
          const options=Campaign.equipment[key];
          const installed=(gear.choices??[]).map((choice,i)=>options[i][choice]).join(' · ');
          const upgrade=(options[gear.tier]??[]).map((name,i)=>b('gear',`${key}.${i}`,`Equip ${name} · ${money(Campaign.gearCost(c,key,i))}`,
            disabled(c)||!units.length||gear.tier>=Campaign.gearCap(c,key)||!Campaign.canPay(c,Campaign.gearCost(c,key,i))||!!due(c,'gear',key))).join('');
          return card(label,count('Soldiers',units.length)+count('Veterancy',Campaign.rank(units))+count('Equipment tier',gear.tier||'Basic')
            +(installed?count('Equipped options',installed):'')
            +`<div class="actions">${b('train',key,`Train · ${money(cost)} · ${days} days`,!Campaign.canTrain(c,key))}
              ${b('demobilize',key,'Demobilize one',!units.length||disabled(c))}
              ${upgrade}</div>`
            +queuedText(c,'train',key)+queuedText(c,'gear',key)
            +build(c,site));
        }).join('')+kitCard(c)+card('Fortifications',['wall','tower','ballista','bastion'].filter(k=>Campaign.buildings[k][1]<=c.level)
          .map(k=>build(c,k)).join('')+(c.level>=3?count('Walls reinforced',c.reinforced?'Yes':'No')
          +b('reinforce','',`Reinforce walls · ${money(Campaign.reinforceCost)} · 4 days`,!Campaign.canReinforce(c))+queuedText(c,'reinforce','wall')
          +count('Dragonbane bolts',`${fmtCampaign(c.bolts)} / ${Campaign.boltBatch.cap}`)
          +b('bolts','',`Make ${Campaign.boltBatch.size} bolts at the workshop · ${money(Campaign.boltBatch.cost)} · ${Campaign.boltBatch.days} days`,!Campaign.canMakeBolts(c))
          +queuedText(c,'bolts','workshop'):''));
    },
    dragon(c){
      const d=c.dragon;
      if(!Campaign.livingDragon(c))return `<p>${d.departed?'The guardian left the village.':'The guardian has fallen.'} The village can still repel the invasion.</p>`;
      const stance=['guard','hunt','rest'].map(k=>b('stance',k,k[0].toUpperCase()+k.slice(1),disabled(c)||d.stance===k||k==='rest'&&c.threat?.wave===3)).join('');
      return count('Dragon level',d.level)+count('Injury health',`${fmtCampaign(d.health)} / ${Campaign.dragonMax(c)}`)
        +count('Favor',d.favor)+count('Provision reserve',d.reserve)+count('Stance',escapeText(d.stance))
        +(c.demand?card('Demand',count('Due day',c.demand.due)+count('Requested',money(c.demand.cost))
          +b('demand','deliver','Meet demand · +9 favor',!Campaign.canPay(c,c.demand.cost)||disabled(c))+b('demand','refuse','Refuse demand · −9 favor',disabled(c))):'')
        +(c.departure?card('The guardian asks to leave',`<p>At zero favor, the guardian will not defend. If it leaves, every building except the Town Center takes ${Campaign.departureDamage(c).map(n=>Math.round(n)).join('–')}% damage and the army loses 5–10% of its soldiers. There is no harvest.</p>`
          +(Campaign.departureRisk(c).length?`<p>Could be destroyed or lose a level: ${Campaign.departureRisk(c).map(k=>escapeText(Campaign.buildings[k][0])).join(', ')}.</p>`:'')
          +b('departure','keep','Ask the guardian to stay',disabled(c))+b('departure','leave','Accept departure',disabled(c))):'')
        +`<div class="actions">${stance}${b('offer','','Offer 5 provisions',c.stock.food<5||disabled(c))}
          ${b('salve','','Use salve · recover 14 health',c.stock.salve<1||d.health>=Campaign.dragonMax(c)||disabled(c))}
          ${b('dragon-grow','','Advance guardian · 12 provisions · 4 livestock · 4 herbs',d.level>=c.level||d.victories<d.level||disabled(c)||!Campaign.canPay(c,{food:12,livestock:4,herbs:4}))}</div>`;
    },
    altar(c){
      const o=c.altar.offer;
      const blessing=Campaign.blessings[c.altar.blessing];
      let recruit=b('summon','',`Pay to summon · ${money(Campaign.summonCost(c))}`,!Campaign.canSummon(c));
      if(o?.arrival)recruit=count('Hero arrives',`Day ${o.arrival}`);
      else if(o){
        recruit=(o.category?count('Offered specialty',escapeText(o.specialty))+count('Effect',Campaign.specialtyEffects[o.specialty]??'')
          +Campaign.traits.map((trait,i)=>b('choose-hero',i,`Recruit · ${trait}`,disabled(c))).join('')
          +b('reroll','',`Reroll ${o.rerolls+1} · ${money(Object.fromEntries(Object.entries(o.cost).map(([k,v])=>[k,Math.ceil(v*(o.rerolls+1)*.5)])))}`,
            disabled(c)||o.rerolls>=3||!Campaign.categories[o.category].some(x=>x!==o.specialty&&!c.heroes.some(h=>h.specialty===x))):o.options.map(k=>b('category',k,k[0].toUpperCase()+k.slice(1),disabled(c))).join(''))
          +b('cancel-hero','','Cancel summoning · no refund',disabled(c));
      }
      return count('Altar blessing',blessing||'None selected')+count('Hero slots filled',`${c.heroes.length} / ${c.level-1}`)
        +count('Altar status',c.day<c.altar.lockedUntil?`Locked until Day ${c.altar.lockedUntil}`:'Ready')
        +`<div class="actions">${Object.entries(Campaign.blessings).map(([id,label])=>b('bless',id,label,c.day<c.altar.lockedUntil||id===c.altar.blessing||disabled(c))).join('')}</div>`
        +card('Summoning',recruit)
        +c.heroes.map((h,i)=>card(escapeText(h.specialty),count('Effect',Campaign.specialtyEffects[h.specialty]??'')+count('Trait',Campaign.traits[h.trait])+count('Level',h.level)+count('Health',h.health)
          +count('Battle position',escapeText(h.mode))+`<div class="actions">${['inside','fortifications','engage'].map(k=>b('hero-mode',`${i}.${k}`,k,h.mode===k||disabled(c))).join('')}
          ${b('hero-train',i,'Level up · 8 provisions · 1 equipment',h.level>=4||disabled(c)||!Campaign.canPay(c,{food:8,equipment:1}))}
          ${b('dismiss',i,'Dismiss · no refund',c.day<c.altar.lockedUntil||disabled(c)||!!o)}</div>`)).join('');
    },
    threat(c){
      const t=c.threat,day=Campaign.nextAttack(c);
      const heading=c.invasionAt!==null&&day===c.invasionAt?`Invasion wave ${c.wave+1}`:'Next raid';
      if(c.status!=='active')return `<p>${ending(c)}</p>${b('pane','records','Review battle reports')}${b('pane','checkpoints','View checkpoints')}`;
      if(!t)return (day===null?'<p>No attack is expected.</p>':count(heading,`Day ${day} · ${day-c.day} days away`))+count('Army power',Campaign.armyPower(c))
        +invasionCard(c)+'<p>Four days before contact, the watch reports the incoming force. Scouts can then investigate.</p>';
      const intel=t.intel;
      const estimate=intel&&intel.roll>1&&intel.margin>=-4?(intel.margin>=5?`${t.field} field · ${t.boss} flying`:
        `${Math.round(t.field*(intel.margin>=0?.9:.7))}–${Math.round(t.field*(intel.margin>=0?1.1:1.3))} field`):'Unconfirmed';
      return count(t.wave?`Invasion wave ${t.wave}`:'Raid',`Day ${t.day} · ${Math.max(0,t.day-c.day)} days away`)
        +count('Estimated force',estimate)+count('Army power',Campaign.armyPower(c))
        +(intel?count('Scouting roll',`${fmtCampaign(intel.roll)} → ${fmtCampaign(intel.total)} against ${fmtCampaign(intel.dc)}`)
          +(intel.roll>1&&intel.margin>=0?count('Threat type',escapeText(t.type)):''):'')
        +(t.flier?`<p>A ${escapeText(t.type)} flies with these raiders. Only your guardian, ballistae and soldiers carrying the anti-dragon kit can hurt it. Unopposed, it burns stores and wounds soldiers, then flies off.</p>`:'')
        +(t.wave===3?'<p>The evil dragon accompanies the final wave. Invasion forces fight until defeated or the Town Center falls.</p>':'')
        +invasionCard(c)
        +b('scout','watch','Send scout · 3 provisions · 1 day',!Campaign.free(c)||c.day+1>=t.day||!!intel||!!due(c,'scout','watch')||c.stock.food<3)
        +queuedText(c,'scout','watch')
        +b('fight','','Resolve battle',c.day<t.day||resolvingBattle);
    },
    encounters(c){
      const e=c.event,h=e&&CampaignEvents.roster[e.id];
      let current='<p>No encounter is waiting for a decision.</p>';
      if(h){
        const caption=CampaignEvents.captions[e.id];
        current=card(h.title,`<figure class="encounter-still"><img src="encounters/${e.id}.jpg" alt="" loading="lazy" onerror="this.remove()">`
            +`<figcaption>${escapeText(caption??'')}</figcaption></figure>`
          +`<p>${CampaignEvents.describe(c,e.id)}</p>`+(h.hold?`<p class="hint">${h.hold}</p>`:'')
          +encounterStocks(c,h)
          +count('Deadline',`Day ${e.due} · ${Math.max(0,e.due-c.day)} ${e.due-c.day===1?'day':'days'} left`)
          +(e.target?count('Affected building',escapeText(Campaign.buildings[e.target]?.[0]??e.target)):'')
          +`<div class="actions">${h.options.map((choice,i)=>b('event',i,choice.label,disabled(c)||!choice.enabled(c))).join('')}
          ${b('event','pass',h.miss?'Accept the consequence':'Pass on the encounter',disabled(c))}
          ${b('clip',e.id,'Replay clip')}</div>`);
      }
      return current+(c.eventHistory.length?card('Encounter history',c.eventHistory.slice().reverse().map(h=>count(`Day ${h.day} · ${CampaignEvents.roster[h.id]?.title??'Encounter'}`,escapeText(h.result))).join('')):'');
    },
    journal(c){
      const fragments=CampaignEvents.journalEntries;
      return c.journal.map(id=>Campaign.stories[id]??fragments[id]).filter(Boolean).map(([label,copy])=>card(label,`<p>${copy}</p>`)).join('')
        +card('Village ledger',c.log.slice(-18).reverse().map(x=>count(`Day ${x.day}`,escapeText(x.text))).join(''));
    },
    records(c){
      const list=c.reports.slice().reverse();
      return (c.status!=='active'?card('Campaign outcome',`<p>${ending(c)}</p>${b('pane','checkpoints','View checkpoints')}`):'')
        + b('first-report','','Read the first raid report')
        + (list.length?list.map((r,index)=>card(`Day ${r.day} · ${r.wave?`Wave ${r.wave}`:'Raid'} · ${escapeText(r.outcome)}`,
          count('Available field strength / flying strength',`${fmtCampaign(r.field)} / ${fmtCampaign(r.boss)}`)
          +count('Wall health',`${fmtCampaign(r.wallBefore)} → ${fmtCampaign(r.wallAfter)}`)
          +count('Town Center health',`${fmtCampaign(r.hallBefore)} → ${fmtCampaign(r.hallAfter)}`)
          +count('Guardian health',`${fmtCampaign(r.guardianBefore)} → ${fmtCampaign(r.guardianAfter)}`)
          +Object.entries(Campaign.troopTypes).filter(([key])=>r.casualties[key]>0).map(([key,t])=>count(`${t[0]} lost`,r.casualties[key])).join('')
          +Object.entries(Campaign.resources).filter(([key])=>r.plunder[key]>0).map(([key,label])=>count(`${label} taken`,r.plunder[key])).join('')
          +(r.duel?count('Guardian duel',escapeText(r.duel)):'')+(r.counter!==null&&r.counter!==undefined?count('Invasion countered',`${Math.round(r.counter*100)}%`):'')
          +(r.kitRight!==null&&r.kitRight!==undefined?count('Anti-dragon kit share',r.kitRight?'Matched the threat':'Did not match the threat'):'')
          +(r.levelsLost?count('Building levels lost',r.levelsLost):'')+(r.deadlock?`<p>${escapeText(r.deadlock)}.</p>`:'')
          +`<details ${index===0?'open':''}><summary>${r.rounds.length} combat ${r.rounds.length===1?'round':'rounds'}</summary><table class="production-table"><thead><tr><th scope="col">Round</th><th scope="col">Enemy field</th><th scope="col">Flying</th><th scope="col">Incoming</th><th scope="col">Damage dealt</th></tr></thead><tbody>`
          +r.rounds.slice(0,60).map(r=>`<tr>${['round','field','boss','incoming','damage'].map(k=>`<td>${fmtCampaign(r[k])}</td>`).join('')}</tr>`).join('')
          +'</tbody></table></details>')).join(''):'<p>No campaign battles have been resolved yet.</p>');
    },
    checkpoints(c){
      return '<p>Restart from a village milestone with the economy, queues, and random state saved at that point.</p>'
        +Object.entries(c.checkpoints).map(([l,point])=>card(`Village Level ${l}`,count('Saved day',point.day)
          +b('restore',l,`Restart from Level ${l}`))).join('');
    }
  };
  function kitCard(c){
    if(c.level<2)return '';
    const eligible=Object.values(c.army).flat().length&&Object.entries(c.gear).some(([k,g])=>g.tier>=2&&c.army[k].length);
    return card('Anti-dragon kit','<p>Soldiers at equipment tier 2 or higher can carry the kit. Only kit carriers, ballistae and your guardian can hurt flying raiders and the evil dragon. Kit carriers fight 10% weaker against armies.</p>'
      +count('Share of eligible soldiers carrying the kit',`${Math.round(c.kitShare*100)}%`)
      +`<div class="actions">${Campaign.kitShares.map(s=>b('kit',String(s),`${Math.round(s*100)}%`,disabled(c)||!eligible||c.kitShare===s)).join('')}</div>`);
  }
  function invasionCard(c){
    if(c.level<4||!c.invasionType)return '';
    const known=c.invasionKnown, type=c.invasionType;
    const when=c.invasionAt!==null?count(`Invasion wave ${c.wave+1}`,`Day ${c.invasionAt} · ${Math.max(0,c.invasionAt-c.day)} days away`):'';
    return card('The coming invasion',when+(known?count('Invasion type',Campaign.typeNames[type])+count('Counter',Campaign.counters[type])
      :'<p>The scouts have not identified the invasion force yet.</p>'
        +(c.invasionIntel?count('Last scouting roll',`${c.invasionIntel.total} against ${c.invasionIntel.dc}`):'')
        +b('scout-invasion','watch','Send scouts to identify the invasion · 3 provisions · 2 days',disabled(c)||!Campaign.free(c)||c.stock.food<3||!!due(c,'scout-invasion','watch')||c.day<(c.invasionIntel?.day??0)+5)
        +queuedText(c,'scout-invasion','watch')));
  }
  function build(c,key,showTitle=true){
    const d=c.buildings[key],label=Campaign.buildings[key][0];
    const project=c.queue.find(j=>j.kind==='build'&&j.key===key);
    return `<div class="campaign-building">${showTitle?count(label,d.level?`Level ${d.level} · ${fmtCampaign(d.health)}% condition`:'Unbuilt'):count('Building condition',d.health)}
      <div class="actions">${b('build',key,`${d.level?'Upgrade':'Build'} ${label} · ${money(Campaign.buildCost(c,key))}`,!Campaign.canBuild(c,key))}
      ${d.level&&d.health<100?b('repair',key,`Repair · ${money(Campaign.repairCost(c,key))}`,!Campaign.canRepair(c,key)):''}
      ${project?b('accelerate',key,'Assign another builder · finish one day sooner',disabled(c)||!Campaign.free(c)||project.day<=c.day+1||project.workers>=3):''}</div>
      ${queuedText(c,'build',key)}${queuedText(c,'repair',key)}</div>`;
  }
  function ending(c){
    return {victory:'Victory. The village repelled all three invasion waves and the Town Center still stands.',
      defeat:'Defeat. The village can no longer continue. Review the ledger or restart from a milestone.',
    }[c.status]??'';
  }
  // Current stocks for the resources an encounter's choices use (instructions §2.3: show stocks, exact cost, deadline).
  const encounterKeys={'01':['food'],'02':['salve','food'],'03':['grain','food'],'04':['livestock','food'],'07':['timber'],'08':['timber','stone'],
    '09':['herbs'],'10':['food','equipment'],'11':['grain','timber'],'12':['timber','stone'],'13':['grain','food'],'16':['timber']};
  function encounterStocks(c,h){
    const id=Object.keys(CampaignEvents.roster).find(k=>CampaignEvents.roster[k]===h);
    const keys=encounterKeys[id]??[];
    const beds=['01','04'].includes(id)?count('Free beds',Math.max(0,Campaign.beds(c)-c.residents)):'';
    const workers=h.options.some(o=>o.label.toLowerCase().includes('worker'))?count('Free workers',Campaign.free(c)):'';
    return beds+workers+keys.map(k=>count(Campaign.resources[k],fmtCampaign(c.stock[k]))).join('');
  }
  // Encounter clips: played once when an encounter opens (unless the player chose text only), with Skip.
  // Replays only on request. The offer itself is always text, in the Encounters pane.
  const CLIPS_KEY='emberhollow.encounterClips';
  function clipsEnabled(){ try { return localStorage.getItem(CLIPS_KEY)!=='off'; } catch { return true; } }
  function setClipsEnabled(on){ try { localStorage.setItem(CLIPS_KEY,on?'on':'off'); } catch { /* storage blocked */ } }
  function clip(id){
    if(!CampaignEvents.roster[id])return false;
    stop();
    const dialog=$('encounterMedia'), video=$('encounterVideo');
    $('encounterMediaTitle').textContent=CampaignEvents.roster[id].title;
    $('encounterCaption').textContent=CampaignEvents.captions[id]??'';
    $('encounterPlay').hidden=true;
    video.hidden=false;
    video.poster=`encounters/${id}.jpg`;
    video.src=`encounters/${id}.mp4`;
    video.onended=()=>dialog.close();
    video.onerror=()=>{ video.hidden=true; };
    if(!dialog.open)dialog.showModal();
    // Browsers may block autoplay with sound until the player has clicked the page: then show a Play button.
    video.play()?.catch(()=>{ $('encounterPlay').hidden=false; });
    return true;
  }
  // Called when the day advance opens a new encounter. Plays its clip once; a reload never replays it.
  function openingClip(c){
    const e=c.event;
    if(!e||e.clipShown)return false;
    e.clipShown=true;
    return clipsEnabled()&&clip(e.id);
  }
  function renderPane(c,pane){
    const tabs=Object.entries(names).map(([key,label])=>`<button data-action="campaign:pane:${key}" aria-pressed="${pane===key}">${label}${key==='encounters'&&c.event?' · New':''}</button>`).join('');
    return `<nav class="campaign-tabs" aria-label="Campaign sections">${tabs}</nav>`
      +count('Village day',c.day)+(pane==='records'||c.status==='active'?'':`<p>${ending(c)}</p>`)
      +panels[pane](c);
  }
  return { renderPane, clip, openingClip, clipsEnabled, setClipsEnabled, names };
})();
