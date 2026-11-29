// Pointer lock supplies relative motion through a full turn, even at the edges
// of the monitor. Embedded previews may only provide canvas-local mouse events.
export function createMouseLook(canvas,canLook,turn,onEscape){
  let enabled=false,pending=false,releasing=false,owned=false;
  let lastX=null,lastY=null,edgeX=0,edgeY=0;
  const sensitivity=.0021;
  const locked=()=>document.pointerLockElement===canvas;

  function resetMotion(){lastX=null;lastY=null;edgeX=0;edgeY=0;}
  function edgeSpeed(position,size){
    const margin=24;
    const nearEnd=Math.max(0,(position-(size-1-margin))/margin);
    const nearStart=Math.max(0,(margin-position)/margin);
    return Math.max(-1,Math.min(1,nearEnd-nearStart));
  }
  function trackEdge(event){
    edgeX=edgeSpeed(event.clientX,innerWidth);
    edgeY=edgeSpeed(event.clientY,innerHeight);
  }
  function suspend(){
    resetMotion();owned=false;canvas.classList.remove('fps-look');
    if(locked()&&!releasing){
      releasing=true;
      document.exitPointerLock();
    }
  }
  function resume(){
    if(!enabled||!canLook())return;
    canvas.classList.add('fps-look');
    if(locked()||pending||releasing||!canvas.requestPointerLock)return;
    if(navigator.userActivation && !navigator.userActivation.isActive)return;
    pending=true;
    try{
      canvas.requestPointerLock()?.catch(()=>{pending=false;});
    }catch{pending=false;}
  }
  function start(pointer){
    enabled=true;resetMotion();
    if(pointer){lastX=pointer.clientX;lastY=pointer.clientY;}
    canvas.focus({preventScroll:true});resume();
  }
  function free(){enabled=false;suspend();}

  document.addEventListener('pointerlockerror',()=>{pending=false;});
  document.addEventListener('pointerlockchange',()=>{
    resetMotion();
    if(locked()){
      pending=false;owned=true;
      if(!enabled||!canLook())suspend();
      else canvas.focus({preventScroll:true});
    }else if(releasing){
      releasing=false;pending=false;
      resume();
    }else if(owned){
      // Closely spaced requests can queue extra change events after a release.
      // Only losing a lock we actually held is the browser's Escape action.
      owned=false;
      if(enabled&&canLook())onEscape();
    }
  });
  document.addEventListener('mousemove',event=>{
    if(!enabled||!canLook()||releasing)return;
    if(locked()){
      turn(event.movementX*sensitivity,event.movementY*sensitivity);
      return;
    }
    if(event.target!==canvas){resetMotion();return;}
    trackEdge(event);
    if(lastX!==null)turn((event.clientX-lastX)*sensitivity,(event.clientY-lastY)*sensitivity);
    lastX=event.clientX;lastY=event.clientY;
  });
  canvas.addEventListener('mouseleave',event=>{
    resetMotion();
    // An embedded view stops receiving mouse moves once the cursor crosses its border.
    if(event.relatedTarget===null && enabled && canLook() && !locked())trackEdge(event);
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)resetMotion();});
  window.addEventListener('blur',resetMotion);
  return {start,resume,suspend,free,get enabled(){return enabled;},tick(dt){
    if((edgeX||edgeY)&&enabled&&!locked()&&canLook())turn(edgeX*dt*1.8,edgeY*dt*1.8);
  }};
}
