import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot=path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot=path.resolve(workspaceRoot,"../..");
const allowedRoots=[workspaceRoot,path.resolve(repositoryRoot,"packages/neuro-weave-core")];
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8"};
const server=http.createServer(async(request,response)=>{
  try{
    const pathname=decodeURIComponent(new URL(request.url,"http://localhost").pathname);
    if(pathname==="/favicon.ico"){
      response.writeHead(204,{"cache-control":"no-store"});
      response.end();
      return;
    }
    const relative=pathname==="/"
      ?"packages/neuro-weave-workspace/index.html"
      :pathname.startsWith("/")?pathname.slice(1):pathname;
    const file=path.resolve(repositoryRoot,relative);
    const allowed=allowedRoots.some(root=>file===root||file.startsWith(root+path.sep));
    if(!allowed){response.writeHead(403);response.end("Forbidden");return}
    const body=await readFile(file);
    response.writeHead(200,{"content-type":types[path.extname(file)]??"application/octet-stream","cache-control":"no-store"});
    response.end(body);
  }catch{
    response.writeHead(404,{"content-type":"text/plain; charset=utf-8"});response.end("Not found");
  }
});
const port=Number(process.env.PORT??4173);
server.listen(port,"127.0.0.1",()=>process.stdout.write("NeuroWeave workspace: http://127.0.0.1:"+port+"\n"));
