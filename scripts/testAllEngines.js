#!/usr/bin/env node

/// License: MIT

"use strict";

var execFileSync = require("child_process").execFileSync;
var findEngine = require("./findEngine.js");
var testPath = require("path").join(__dirname, "..", "tester.js");

var engines = ["lite", "lite-single", "asm", "full", "single"];

engines.forEach(function (engineType)
{
    var enginePath = findEngine(engineType);
    var options = ["--engine-path=" + enginePath];
    
    /// The ASM engine is slower.
    if (engineType === "asm") {
        options.push("--delay-modifier=4");
    }
    
    console.log("\n - Testing " + engineType + "...");
    execFileSync(testPath, options, {stdio: "inherit"});
});
