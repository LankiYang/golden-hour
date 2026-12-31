// One-time authoring tool: open the printed local URL and wait for completion.
// All generated files come from the shipped renderer, no external assets.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { decodeOperators } from "../client/startup-geometry.js";
import { mergeStudioIcons } from "./armoury-icons.mjs";
const root = path.resolve(import.meta.dirname, "..");
const bundleHash = createHash("sha256").update(await fs.readFile(path.join(root, "dist/game.js"))).digest("hex");
const exportCode = `
const wait=setInterval(async()=>{
 if(!window.GH?.ready)return;clearInterval(wait);
 const {encodeOperators,captureGrips}=await import('/client/startup-geometry.js');
 const {captureMaterials}=await import('/client/startup-cache.js');
 const geometries=[0,1].map(team=>GH.debug.match.bots.find(bot=>bot.team===team).char.body.geometry);
 const grips=Object.values(GH.debug.vm.guns).filter(gun=>gun.id!=='pistol').map(gun=>captureGrips(gun.id,gun));
 for(const id of ['ar','smg','shotgun']){
  const gun=GH.debug.vm.ctx.buildGun(id,{detail:'view',build:{optic:'irons',muzzle:'none',underbarrel:'none',magazine:'std',stock:'std',camo:'factory'}});
  grips.push(captureGrips(id,gun));
 }
 const teamMaterials=[0,1].map(team=>GH.debug.match.bots.find(bot=>bot.team===team).char.body.material);
 const materials=captureMaterials({normal:teamMaterials[0].normalMap,camo0:teamMaterials[0].map,camo1:teamMaterials[1].map});
 const models=await fetch('/__bake/operators',{method:'POST',body:encodeOperators(geometries,'${bundleHash}',grips,materials)});
 const studio=GH.debug.ctx.hud.studio;
 const data={schema:1,flat:Array.from(studio.flat),cards:Array.from(studio.cards),shaded:studio.shaded,swatches:Array.from(GH.debug.swatches,([key,canvas])=>[key,canvas.toDataURL('image/png')])};
 const response=await fetch('/__bake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const result=document.createElement('p');result.id='bake-result';result.textContent=response.ok&&models.ok?'启动资源预烘焙完成，可关闭此页。':'预烘焙失败';result.style='position:fixed;inset:32px;z-index:9999;background:#14251e;padding:24px;color:white';document.body.append(result);
},100);`;
http
  .createServer(async (req, res) => {
    try {
      if (req.url === "/__bake/operators" && req.method === "POST") {
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > 16 * 1024 * 1024) throw Error("operator pack too large");
          chunks.push(chunk);
        }
        const data = Buffer.concat(chunks);
        const pack = decodeOperators(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), bundleHash);
        await fs.mkdir(path.join(root, "assets"), { recursive: true });
        await fs.writeFile(path.join(root, "assets/operators.bin"), data);
        await fs.writeFile(path.join(root, "assets/grips.json"), JSON.stringify({ schema: 1, source: bundleHash, grips: pack.grips }));
        console.log("Baked assets/operators.bin:", data.length, "bytes");
        res.end("ok");
        return;
      }
      if (req.url === "/__bake" && req.method === "POST") {
        let data = "";
        for await (const chunk of req) {
          data += chunk;
          if (data.length > 8e6) throw Error("too large");
        }
        const value = JSON.parse(data);
        if (value.schema !== 1 || value.flat.length < 5 || !value.shaded.frag)
          throw Error("invalid pack");
        value.source = bundleHash;
        await fs.mkdir(path.join(root, "assets"), { recursive: true });
        const target = path.join(root, "assets/armoury.json");
        const previous = await fs.readFile(target, "utf8").catch(error => {
          if (error.code !== "ENOENT") throw error;
          return "null";
        });
        const atlas = JSON.stringify(mergeStudioIcons(value, JSON.parse(previous)));
        await fs.writeFile(target, atlas);
        console.log(
          "Baked assets/armoury.json:",
          Buffer.byteLength(atlas),
          "bytes",
        );
        res.end("ok");
        return;
      }
      if (req.url === "/__bake.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(exportCode);
        return;
      }
      const pathname = decodeURIComponent(
        new URL(req.url, "http://localhost").pathname,
      );
      const name = pathname === "/" ? "index.html" : pathname.slice(1);
      if (
        !["index.html", "i18n-zh.js", "dist/game.js"].includes(name) &&
        !/^client\/[a-z-]+\.(js|css)$/.test(name)
      ) {
        res.writeHead(404).end();
        return;
      }
      let data = await fs.readFile(path.join(root, name));
      res.setHeader(
        "Content-Type",
        name.endsWith(".html")
          ? "text/html"
          : name.endsWith(".css")
            ? "text/css"
            : "text/javascript",
      );
      if (name === "index.html")
        data = Buffer.from(
          data
            .toString()
            .replace("</body>", '<script src="/__bake.js"></script></body>'),
        );
      res.end(data);
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  })
  .listen(3002, "127.0.0.1", () =>
    console.log("Bake startup assets: http://localhost:3002/?bake=1"),
  );
