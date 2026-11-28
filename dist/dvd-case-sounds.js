import {roomSoundContext} from './room-audio.js';

const takes={
  open:['case-open-1','case-open-2'], close:['case-close-1','case-close-2'],
  out:['sleeve-out'], in:['sleeve-in']
};
const buffers=new Map();
function load(context,name){
  if(!buffers.has(name)){
    const url=new URL('./audio/dvd/'+name+'.wav',import.meta.url);
    buffers.set(name,fetch(url).then(response=>{
      if(!response.ok)throw Error('DVD sound unavailable: '+name);
      return response.arrayBuffer();
    }).then(bytes=>context.decodeAudioData(bytes)).catch(error=>{
      buffers.delete(name);throw error;
    }));
  }
  return buffers.get(name);
}

const clamp=value=>Math.max(0,Math.min(1,value));
// Track the furthest point in the current direction. Small slider jitter and
// repeated render frames should never sound like repeated pulls on the sleeve.
function motion(position){
  let extreme=position,direction=0;
  return value=>{
    const delta=value-extreme;
    if(delta*direction>0){extreme=value;return 0;}
    if(Math.abs(delta)<.018)return 0;
    extreme=value;direction=Math.sign(delta);return direction;
  };
}

export function createDvdCaseSounds(){
  const nextTake={open:0,close:0},voices=new Set();
  let context,box=false,slide,hinge,generation=0;

  function silence(){
    generation++;
    for(const voice of voices){
      const now=context.currentTime;
      voice.gain.gain.setTargetAtTime(0,now,.004);
      voice.source.stop(now+.02);
    }
    voices.clear();
  }
  function clear(){silence();slide=hinge=null;}
  function prepare(item){
    const boxDvd=item.seasons?.some(season=>season.format==='dvd');
    if(item.releaseKind!=='dvd'&&!boxDvd)return;
    context=roomSoundContext();
    if(!context)return;
    const actions=boxDvd?Object.keys(takes):['open','close'];
    for(const action of actions)for(const name of takes[action])load(context,name).catch(()=>{});
  }
  function select(format,isBox,progress){
    clear();
    if(format!=='dvd')return;
    box=isBox;
    if(box)slide=motion(clamp(3*progress-1));
    hinge=motion(box?clamp(3*progress-2):progress);
  }
  async function play(actions){
    silence();
    const ticket=generation;
    context=roomSoundContext();
    if(!context||document.hidden)return;
    const names=actions.map(action=>{
      const options=takes[action];
      if(options.length===1)return options[0];
      const name=options[nextTake[action]];nextTake[action]=1-nextTake[action];return name;
    });
    try{
      const clips=await Promise.all(names.map(name=>load(context,name)));
      if(context.state!=='running')await context.resume();
      if(ticket!==generation||document.hidden||context.state!=='running')return;
      let when=context.currentTime;
      for(const buffer of clips){
        const source=context.createBufferSource(),gain=context.createGain(),voice={source,gain};
        source.buffer=buffer;source.connect(gain).connect(context.destination);voices.add(voice);
        source.onended=()=>{voices.delete(voice);source.disconnect();gain.disconnect();};
        source.start(when);
        when+=buffer.duration;
      }
    }catch{/* A failed recording does not interrupt the 3D inspection. */}
  }
  function update(progress){
    if(!hinge)return;
    const pull=slide?.(clamp(3*progress-1))||0;
    const lid=hinge(box?clamp(3*progress-2):progress);
    if(!pull&&!lid)return;
    const actions=[];
    if(pull>0)actions.push('out');
    if(lid)actions.push(lid>0?'open':'close');
    if(pull<0)actions.push('in');
    void play(actions);
  }
  return {prepare,select,update,clear};
}
