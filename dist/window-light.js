import * as T from './vendor/three.module.js';
import {solarAt} from './room-time.js';

export const probeGrid = {
  width: 136, depth: 109, x: -13.7, z: -12.0, pitch: .22, nearWall: .09,
  columns: 6, layers: [14,14,20], ceiling: [4.2,4.2,6.4],
  sun: [.38,.84,.55]
};
const grid = probeGrid;
const atlasRows = Math.ceil(grid.layers.reduce((sum,n)=>sum+n) / grid.columns);

// The two halves of the atlas store window visibility and the first directional
// moment of the sky. Both are measured against the furnished Blender building.
const fieldGLSL = `
uniform sampler2D windowField;
uniform vec3 sunDirection, skyColor, beamColor;
vec2 windowTileUV(vec2 cell, float slice) {
  vec2 tile = vec2(mod(slice, ${grid.columns}.0), floor(slice / ${grid.columns}.0));
  return (tile + (cell + 0.5) / vec2(${grid.width}.0, ${grid.depth}.0)) / vec2(${2*grid.columns}.0, ${atlasRows}.0);
}
void windowIrradiance(vec3 p, vec3 n, out vec3 sky, out float sun) {
  p += n * 0.135;
  float storey = clamp(floor(p.y / ${grid.ceiling[0]}), 0.0, 2.0);
  float height = storey < 2.0 ? ${grid.ceiling[0]} : ${grid.ceiling[2]};
  float last = storey < 2.0 ? ${grid.layers[0]-1}.0 : ${grid.layers[2]-1}.0;
  float layer = clamp((p.y - storey * ${grid.ceiling[0]} - ${grid.nearWall}) / (height - ${2*grid.nearWall}), 0.0, 1.0) * last;
  vec2 cell = clamp((p.xz - vec2(${grid.x.toFixed(1)}, ${grid.z.toFixed(1)})) / ${grid.pitch}, vec2(0.0), vec2(${grid.width-1}.0, ${grid.depth-1}.0));
  vec2 lo = windowTileUV(cell, ${grid.layers[0]}.0 * storey + floor(layer));
  vec2 hi = windowTileUV(cell, ${grid.layers[0]}.0 * storey + min(floor(layer) + 1.0, last));
  float openness = mix(texture2D(windowField, lo).r, texture2D(windowField, hi).r, fract(layer));
  vec2 halfAtlas = vec2(0.5, 0.0);
  vec3 incoming = 2.0 * mix(texture2D(windowField, lo + halfAtlas).rgb,
                            texture2D(windowField, hi + halfAtlas).rgb, fract(layer)) - 1.0;
  float flux = 1.8 * openness * openness;
  // Some light scatters in the glass and bounces off the reveal and floor.
  sky = skyColor * flux * (0.29 + 1.30 * max(dot(n, incoming), 0.0));
  // Iced glass spreads the solar beam into the solid angle of the real opening.
  // A window on the shaded side receives diffuse skylight only.
  sun = min(1.0, 2.1 * flux) * smoothstep(0.18, 0.86, dot(incoming, sunDirection));
}
`;

const windowContribution = `
  vec3 worldPoint = cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz;
  vec3 worldNormal = inverseTransformDirection(geometryNormal, viewMatrix);
  vec3 windowSky;
  float admittedSun;
  windowIrradiance(worldPoint, worldNormal, windowSky, admittedSun);
  irradiance += PI * windowSky;
  IncidentLight windowSun;
  windowSun.direction = transformDirection(sunDirection, viewMatrix);
  windowSun.color = beamColor * admittedSun;
  windowSun.visible = true;
  RE_Direct(windowSun, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  #include <lights_fragment_end>
`;

// A small periodic normal field gives pressed glass variations in thickness.
// The transmission pass samples the actual garden from the active camera.
function pressedGlass() {
  const n=64, data=new Uint8Array(n*n*4), turn=2*Math.PI/n;
  function height(x,y) {
    x*=turn; y*=turn;
    return Math.sin(2*x+.7*Math.sin(3*y))+.58*Math.sin(3*y+.9*Math.cos(x))+
      .22*Math.sin(7*x+4*y)+.08*Math.cos(11*y-3*x);
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
    const normal=new T.Vector3(height(x-1,y)-height(x+1,y),height(x,y-1)-height(x,y+1),1).normalize();
    const i=4*(y*n+x);
    data[i]=Math.round(127.5*(1+normal.x));data[i+1]=Math.round(127.5*(1+normal.y));
    data[i+2]=Math.round(127.5*(1+normal.z));data[i+3]=255;
  }
  const normalMap=new T.DataTexture(data,n,n);
  normalMap.wrapS=normalMap.wrapT=T.RepeatWrapping;
  normalMap.minFilter=T.LinearMipmapLinearFilter;normalMap.magFilter=T.LinearFilter;
  normalMap.generateMipmaps=true;normalMap.needsUpdate=true;
  return new T.MeshPhysicalMaterial({name:'Pressed glass · garden view',color:'#e3eee8',roughness:.19,
    metalness:0,transmission:.94,ior:1.48,thickness:.12,normalMap,normalScale:new T.Vector2(.44,.44),
    specularIntensity:.68});
}

export function createWindowLighting(worldRenderer) {
  const field=new T.TextureLoader().load(new URL('./art/window-light.png',import.meta.url).href);
  field.flipY=false;field.generateMipmaps=false;field.minFilter=field.magFilter=T.LinearFilter;
  worldRenderer.transmissionResolutionScale=.33;
  const prepared=new WeakSet(),glass=pressedGlass();
  const direction={value:new T.Vector3()},sky={value:new T.Color()},beam={value:new T.Color()};
  let previousSolar;
  function update(solar=solarAt()) {
    if(solar===previousSolar)return;
    previousSolar=solar;direction.value.copy(solar.direction);
    const day=solar.daylight,gold=solar.warmth;
    sky.value.setRGB(.85*day+.015,.95*day+.021,1.06*day+.040);
    beam.value.setRGB(3.10,2.97-1.38*gold,2.76-1.95*gold).multiplyScalar(solar.direct);
  }
  function prepare(material) {
    if(!material?.isMeshStandardMaterial)return material;
    if(material.name==='M04 Pressed garden glass'||material.name==='M04 | Molded glass and transmitted garden light'||
      material.map?.image?.src?.endsWith('/art/glass-block.webp'))return glass;
    if(material===glass||prepared.has(material))return material;
    prepared.add(material);
    const previousCompile=material.onBeforeCompile, previousKey=material.customProgramCacheKey();
    material.onBeforeCompile=function(shader,renderer){
      previousCompile.call(this,shader,renderer);
      if(renderer!==worldRenderer)return;
      Object.assign(shader.uniforms,{windowField:{value:field},sunDirection:direction,skyColor:sky,beamColor:beam});
      shader.fragmentShader=fieldGLSL+shader.fragmentShader.replace('#include <lights_fragment_end>',windowContribution);
    };
    material.customProgramCacheKey=()=>previousKey+'-ist-window-light';
    material.needsUpdate=true; return material;
  }
  function illuminate(root) {
    if(root.userData.exterior)return;
    if(root.material)root.material=Array.isArray(root.material)?root.material.map(prepare):prepare(root.material);
    for(const child of root.children)illuminate(child);
  }
  update();
  return Object.assign(illuminate,{update});
}
