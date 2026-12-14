"""Assemble a private macOS .app from a wheel, a relocatable Python and local solvers.

No downloads. Copies the inputs before relocating and signing. This tool does
not publish binaries or prepare the corresponding third-party source release.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

BASE = Path(__file__).resolve().parent


def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)


def sign(path):
    run("codesign", "--force", "--timestamp=none", "--sign", "-", path)


def minimum_version(paths):
    versions = [(13, 0)]
    for path in paths:
        headers = subprocess.check_output(["otool", "-l", path], text=True)
        versions.extend(tuple(map(int, v.split("."))) for v in re.findall(r"\bminos ([0-9.]+)", headers))
    return ".".join(map(str, max(versions)))


def dependencies(path):
    lines = subprocess.check_output(["otool", "-L", path], text=True).splitlines()
    return [line.split(" (compatibility version")[0].strip() for line in lines[1:]
            if not line.strip().startswith(("/System/", "/usr/lib/"))]


def relocate(source, folder, name):
    """Local Mach-O files with absolute external dylibs, including nested libs."""
    target = folder/name
    shutil.copyfile(source, target)
    target.chmod(0o755)
    edits = []
    for ref in dependencies(source):
        lib = Path(ref)
        if lib.name == name and name.endswith(".dylib"):
            edits += ["-id", "@rpath/"+name]
            continue
        if not lib.is_absolute() or not lib.is_file():
            raise ValueError("resolve non-system libraries before packaging: "+ref)
        sibling = folder/lib.name
        if not sibling.exists():
            relocate(lib, folder, lib.name)
        edits += ["-change", ref, "@loader_path/"+lib.name]
    if edits:
        run("install_name_tool", *edits, target)
    sign(target)
    return target


def python(root, local, wheel):
    libs = sorted((root/"lib").glob("python3.*"))
    if len(libs) != 1 or not libs[0].is_dir():
        raise ValueError("expected one relocatable Python 3 standard library")
    name = libs[0].name
    dylib = "lib"+name+".dylib"
    binary = local/"bin/python3"
    binary.parent.mkdir(parents=True)
    std = local/"lib"/name
    shutil.copytree(libs[0], std, ignore=shutil.ignore_patterns("__pycache__", "site-packages", "test",
                    "tests", "*.pyc", "lib-dynload", "config-*", "idlelib", "tkinter", "turtledemo"))
    (std/"lib-dynload").mkdir()
    # Use a self-contained CPython whose standard extension modules are built in.
    shutil.copyfile(root/"bin"/name, binary)
    binary.chmod(0o755)
    lib = local/"lib"/dylib
    shutil.copyfile(root/"lib"/dylib, lib)
    lib.chmod(0o755)
    run("install_name_tool", "-id", "@rpath/"+dylib, lib)
    sign(lib)
    if dependencies(binary) != ["@rpath/"+dylib]:
        raise ValueError("use a relocatable Python with @rpath/libpython")
    sign(binary)
    with ZipFile(wheel) as packed:
        for member in packed.namelist():
            if (not re.fullmatch(r"(?:prooftrace|prooftrace_viewer-[\w.]+\.dist-info)/.+", member)
                    or ".." in Path(member).parts or "\\" in member):
                raise ValueError("not a Proof Trace wheel")
        packed.extractall(std/"site-packages")
    version = subprocess.check_output([binary,"-I","-B","-c",
        "import prooftrace.runtime,prooftrace.report,sys,os; "
        "assert os.path.samefile(sys.prefix,sys.argv[1]); prooftrace.report.offline(); print(prooftrace.__version__)",local],
        text=True, env={"PATH":"/usr/bin:/bin","LANG":"en_US.UTF-8"}).strip()
    return version


def icon(resources):
    html = (BASE.parent/"prooftrace/web/index.html").read_text(encoding="utf-8")
    svg = re.search(r'<div class="brand">\s*(<svg .*?</svg>)', html, re.S)[1].replace(
        "<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" ', 1)
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp)/"brand.svg"
        source.write_text(svg, encoding="utf8")
        folder = Path(temp)/"AppIcon.iconset"
        folder.mkdir()
        for n in (16,32,128,256,512):
            for scale, tag in ((1,""),(2,"@2x")):
                size = str(n*scale)
                path = folder/f"icon_{n}x{n}{tag}.png"
                run("sips","-s","format","png","-z",size,size,source,"--out",path)
        run("iconutil","--convert","icns",folder,"--output",resources/"AppIcon.icns")


def build(args):
    destination = args.destination.absolute()
    if destination.suffix != ".app" or destination.exists():
        raise ValueError("use a new .app destination")
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as stage:
        app = Path(stage)/destination.name
        contents = app/"Contents"
        mac = contents/"MacOS"
        mac.mkdir(parents=True)
        resources = contents/"Resources"
        solvers = resources/"solvers"
        solvers.mkdir(parents=True)
        shutil.copyfile(BASE/"desktop.py",resources/"desktop.py")
        version = python(args.python_root, resources/"local", args.wheel)
        relocate(args.iprover, solvers, "iproveropt")
        if args.vampire:
            relocate(args.vampire, solvers, "vampire")
        notices=resources/"Notices"
        notices.mkdir()
        for src in args.notice:
            if not src.is_file() or (notices/src.name).exists():
                raise ValueError("use distinct license file names")
            shutil.copyfile(src, notices/src.name)
        (notices/"README.txt").write_text(
            "Private local build. Separate programs keep their respective licenses.\n"
            "Do not redistribute this bundle without reviewing all components and corresponding sources.\n"
            "Proof Trace code and the original problem notices are in the installed wheel metadata.\n"
            "Local copies of Mach-O dependencies were relocated and ad-hoc signed.\n", encoding="utf8")
        digests={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(solvers.iterdir())}
        (resources/"solvers.json").write_text(json.dumps(digests,indent=2)+"\n",encoding="utf8")
        icon(resources)
        minimum = minimum_version([*solvers.iterdir(), resources/"local/bin/python3",
                                   *(resources/"local/lib").glob("*.dylib")])
        info = dict(CFBundleName="Proof Trace", CFBundleDisplayName="Proof Trace",
            CFBundleIdentifier="org.prooftrace.local", CFBundleExecutable="ProofTrace",
            CFBundlePackageType="APPL", CFBundleIconFile="AppIcon",
            CFBundleVersion="1", CFBundleShortVersionString=version,
            LSMinimumSystemVersion=minimum, NSHighResolutionCapable=True,
            NSAppTransportSecurity=dict(NSAllowsLocalNetworking=True))
        (contents/"Info.plist").write_bytes(plistlib.dumps(info))
        run("swiftc","-O","-swift-version","5","-target",platform.machine()+"-apple-macos"+minimum,
            "-framework","WebKit","-framework","AppKit",
            BASE/"Launcher.swift","-o",mac/"ProofTrace")
        sign(app)
        run("codesign","--verify","--deep","--strict",app)
        app.rename(destination)
        print(destination, version, digests)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination",type=Path)
    for flag in ("wheel","python-root","iprover"):
        parser.add_argument("--"+flag,type=Path,required=True)
    parser.add_argument("--vampire",type=Path)
    parser.add_argument("--notice",type=Path,action="append",required=True)
    build(parser.parse_args())


if __name__=="__main__":
    main()
