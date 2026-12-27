import{createRequire}from"node:module";import{writeSync}from"node:fs";
const mark=process.env.KINETIC_MARK;delete process.env.KINETIC_MARK;
// Each line is `number count base64`. After a stop of the server the same line can come twice.
const parts=[];let rest="";
await new Promise(done=>process.stdin.on("data",d=>{rest+=d;const lines=rest.split("\n");rest=lines.pop();for(const l of lines){const[n,of,data]=l.split(" ");if(data===undefined)continue;parts[n]??=data;if(Object.keys(parts).length==of)done()}}).on("end",done));
process.stdin.pause();
let out;
try{
const{code,input}=JSON.parse(Buffer.concat(parts.map(p=>Buffer.from(p,"base64"))));
globalThis.require=createRequire(process.cwd()+"/");
const result=await new (async()=>{}).constructor("input",code)(input);
out=JSON.stringify({result:result===undefined?null:result});
}catch(e){
const at=/<anonymous>:(\d+):\d+/.exec(e?.stack??"");
out=JSON.stringify({error:String(e)+(at?` (line ${at[1]-2})`:"")});
}
// All of it, also into a pipe that is full.
const text=Buffer.from("\n"+mark+out+mark+"\n");
for(let i=0;i<text.length;)try{i+=writeSync(1,text,i)}catch(e){if(e.code!="EAGAIN")throw e}
process.exit(0);
