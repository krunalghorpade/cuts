// Track the visible browser cursor. Holding it at a side edge continues the turn.
export function createMouseLook(canvas,canLook,turn){
  let enabled=false,lastX=null,lastY=null,edge=0;
  const sensitivity=.0021;
  function resetMotion(){lastX=null;lastY=null;edge=0;}
  function start(){enabled=true;resetMotion();canvas.focus({preventScroll:true});}
  function free(){enabled=false;resetMotion();}

  canvas.addEventListener('pointermove',event=>{
    if(event.pointerType!=='mouse'||!enabled||!canLook())return;
    if(lastX!==null)turn((event.clientX-lastX)*sensitivity,(event.clientY-lastY)*sensitivity);
    lastX=event.clientX;lastY=event.clientY;
    const margin=16;
    edge=Math.min(1,Math.max(0,(lastX-innerWidth+margin)/margin))
       -Math.min(1,Math.max(0,(margin-lastX)/margin));
  });
  canvas.addEventListener('pointerleave',resetMotion);
  window.addEventListener('blur',resetMotion);
  return {start,free,resetMotion,get enabled(){return enabled;},tick(dt){
    if(edge&&enabled&&canLook())turn(edge*dt*1.8,0);
  }};
}
