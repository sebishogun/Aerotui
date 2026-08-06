import { generatePolar } from "../../src/analysis/router";
import { createAirfoil } from "../../src/core/airfoil";
import { computeGeometryProperties } from "../../src/core/geometry";
import { writeFileSync } from "node:fs";
const AIRFOILS = ["NACA 0009","NACA 0012","NACA 0015","NACA 2412","NACA 4412","NACA 6412","NACA 2415","NACA 4415"];
const RES = [1e6, 3e6];
const D:any[] = [];
for (const name of AIRFOILS) { const af = createAirfoil(name); const gp = computeGeometryProperties(af.coordinates!);
  for (const Re of RES) { try {
    const polar = await generatePolar(af, { start:-6, end:18, step:1 }, Re, { engine:"xfoil", Ncrit:9 } as any);
    const pts = polar.points.filter(p=>Number.isFinite(p.CL)&&Number.isFinite(p.CD)&&p.CD>0);
    if (pts.length<5) continue;
    let CLmax=-1e9,aCLmax=0,CDmin=1e9,clAtCDmin=0; for(const p of pts){ if(p.CL>CLmax){CLmax=p.CL;aCLmax=p.alpha;} if(p.CD<CDmin){CDmin=p.CD;clAtCDmin=p.CL;} }
    D.push({name,Re,thickness:gp.maxThickness,camber:gp.maxCamber,CLmax,aCLmax,CDmin,clAtCDmin,points:pts.map(p=>({CL:p.CL,CD:p.CD}))});
    process.stderr.write(name+" Re"+(Re/1e6)+"M CLmax="+CLmax.toFixed(3)+"\n");
  } catch(e){ process.stderr.write(name+" ERR\n"); } } }
writeFileSync(process.env.HOME+"/xfoil-ds.json", JSON.stringify(D));
// --- fits ---
function lstsq(X:number[][],y:number[]):number[]{const n=X[0].length;const A=Array.from({length:n},()=>new Array(n).fill(0));const b=new Array(n).fill(0);
 for(let r=0;r<X.length;r++){for(let i=0;i<n;i++){b[i]+=X[r][i]*y[r];for(let j=0;j<n;j++)A[i][j]+=X[r][i]*X[r][j];}}
 for(let c=0;c<n;c++){let p=c;for(let r=c+1;r<n;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;[A[c],A[p]]=[A[p],A[c]];[b[c],b[p]]=[b[p],b[c]];
  for(let r=0;r<n;r++){if(r===c)continue;const f=A[r][c]/A[c][c];for(let j=0;j<n;j++)A[r][j]-=f*A[c][j];b[r]-=f*b[c];}} return b.map((v,i)=>v/A[i][i]);}
const L=(Re:number)=>Math.log10(Re/1e6);
const cl=lstsq(D.map(r=>[1,r.thickness,r.camber,L(r.Re)]), D.map(r=>r.CLmax));
console.log("\nCLmax = "+cl[0].toFixed(3)+" + ("+cl[1].toFixed(3)+")*t + ("+cl[2].toFixed(3)+")*camber + ("+cl[3].toFixed(3)+")*log10(Re/1e6)");
console.log("  mean|err|:", (D.reduce((s,r)=>s+Math.abs(cl[0]+cl[1]*r.thickness+cl[2]*r.camber+cl[3]*L(r.Re)-r.CLmax),0)/D.length).toFixed(3));
const camb=D.filter(r=>r.camber>0.001); const kmd=camb.reduce((s,r)=>s+r.clAtCDmin/r.camber,0)/camb.length;
console.log("CL_mindrag = "+kmd.toFixed(2)+"*camber");
const cd=lstsq(D.map(r=>[1,r.thickness,L(r.Re)]), D.map(r=>r.CDmin));
console.log("CDmin = "+cd[0].toFixed(5)+" + ("+cd[1].toFixed(5)+")*t + ("+cd[2].toFixed(5)+")*log10(Re/1e6)");
const ks:number[]=[]; for(const r of D){const md=kmd*r.camber; for(const p of r.points){const dCL=p.CL-md; if(Math.abs(dCL)>0.4){const kk=(p.CD-r.CDmin)/(dCL*dCL); if(kk>0&&kk<0.1)ks.push(kk);}}}
ks.sort((a,b)=>a-b); console.log("k (bucket curvature) median:", ks[Math.floor(ks.length/2)].toFixed(4));
