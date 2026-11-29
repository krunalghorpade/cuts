// Pointer lock supplies relative motion through a full turn, even at the edges
// of the monitor. Embedded previews may only provide canvas-local mouse events.
export function createMouseLook(canvas,canLook,turn,onEscape){
  let enabled=false,pending=false,releasing=false,owned=false;
  let lastX=null,lastY=null,edge=0;
  const sensitivity=.0021;
  const locked=()=>document.pointerLockElement===canvas;

  function resetMotion(){lastX=null;lastY=null;edge=0;}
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
    if(lastX===null){lastX=event.clientX;lastY=event.clientY;return;}
    const dx=event.clientX-lastX,dy=event.clientY-lastY;
    if(!dx&&!dy)return;
    turn(dx*sensitivity,dy*sensitivity);
    lastX=event.clientX;lastY=event.clientY;
    // In a frame that denies pointer lock, either side still permits a full turn.
    const margin=16;
    edge=Math.min(1,Math.max(0,(lastX-innerWidth+margin)/margin))
       -Math.min(1,Math.max(0,(margin-lastX)/margin));
  });
  canvas.addEventListener('mouseleave',resetMotion);
  window.addEventListener('blur',resetMotion);
  return {start,resume,suspend,free,get enabled(){return enabled;},tick(dt){
    if(edge&&enabled&&!locked()&&canLook())turn(edge*dt*1.8,0);
  }};
}
