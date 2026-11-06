"use strict";

var fs = require("fs");
var p = require("path");

var node_modules = p.join(__dirname, "node_modules");
var basedir = p.join(node_modules, "stockfish");
var bindir = p.join(basedir, "bin");
var stockfishVersion;

function hasEngines()
{
    var moduleConfig;
    var installedModuleConfig;
    try {
        installedModuleConfig = JSON.parse(fs.readFileSync(p.join(basedir, "package.json"), "utf8"));
        moduleConfig = JSON.parse(fs.readFileSync(p.join(__dirname, "..", "package.json"), "utf8"));
    } catch (e) {}
    
    if (moduleConfig) {
        stockfishVersion = moduleConfig.version;
    }
    
    /// Confirm package version.
    if (!installedModuleConfig || !moduleConfig || moduleConfig.version !== installedModuleConfig.version) {
        return false;
    }
    
    /// Make sure the engine files are actually there.
    return fs.existsSync(require(basedir).findEngine());

}

if (!hasEngines()) {
    /// Ensure node_modules exists before installing to get the files into the right place.
    try {
        fs.mkdirSync(node_modules);
    } catch (e) {}
    console.log("-----------------")
    console.log("installing", (stockfishVersion || "latest"))
    console.log("-----------------")
    require("child_process").execFileSync("npm", ["i", "--force", "--no-package-lock", "--no-save", "stockfish@" + (stockfishVersion || "latest")], {cwd: __dirname});
    if (!hasEngines()) {
        console.error("Could not find stockfish engine.");
        process.exit(1);
    }
}

/// Version-agnostic links inside the package's own bin dir, so the examples never
/// hardcode a Stockfish version number:
///   bin/stockfish-lite-single.js  ->  bin/stockfish-19-lite-single.js
function create_flavor_links()
{
    var flavors = ["lite-single", "lite", "single", "asm"],
        findEngine,
        i,
        jsPath,
        base,
        link_name,
        wasmPath,
        link_js,
        link_wasm;
    
    try {
        findEngine = require(basedir).findEngine;
    } catch (e) {
        return;
    }
    
    for (i = 0; i < flavors.length; i += 1) {
        try {
            jsPath = findEngine(flavors[i]);
        } catch (e) {
            continue;
        }
        
        if (!jsPath || !fs.existsSync(jsPath)) {
            continue;
        }
        
        base = p.basename(jsPath);
        /// Drop just the version segment: stockfish-19-lite-single.js -> stockfish-lite-single.js
        link_name = base.replace(/^stockfish-\d+(?=[.\-])/, "stockfish");
        
        /// Never link a file onto itself (would happen if we ever resolved a link).
        if (link_name === base) {
            continue;
        }
        
        link_js = p.join(p.dirname(jsPath), link_name);
        wasmPath = p.join(p.dirname(jsPath), base.replace(/\.js$/i, ".wasm"));
        link_wasm = p.join(p.dirname(jsPath), link_name.replace(/\.js$/i, ".wasm"));
        
        make_link(link_js, jsPath);
        
        if (fs.existsSync(wasmPath)) {
            make_link(link_wasm, wasmPath);
        }
    }
}

function make_link(link_path, target_path)
{
    try {
        fs.unlinkSync(link_path);
    } catch (e) {}
    
    try {
        fs.symlinkSync(target_path, link_path, "file");
    } catch (e) {
        try {
            fs.copyFileSync(target_path, link_path);
        } catch (e2) {
            console.warn("Could not link " + link_path + ": " + e2.message);
        }
    }
}

create_flavor_links();
