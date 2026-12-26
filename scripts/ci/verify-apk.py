#!/usr/bin/env python3
"""Verify an APK contains exactly the expected native ABIs and that 64-bit
libraries are 16 KB page aligned (required by modern Android devices)."""
import struct
import sys
import zipfile

apk = sys.argv[1]
expected = {abi for abi in sys.argv[2].split(",") if abi}

with zipfile.ZipFile(apk) as zf:
    libs = [
        info
        for info in zf.infolist()
        if info.filename.startswith("lib/") and info.filename.endswith(".so")
    ]
    found = {info.filename.split("/")[1] for info in libs}
    print(f"APK native ABIs: {sorted(found)} (expected {sorted(expected)})")
    if found != expected:
        raise SystemExit(f"ABI mismatch: found {sorted(found)}, expected {sorted(expected)}")
    for info in libs:
        abi = info.filename.split("/")[1]
        print(f"  {info.filename}: {info.file_size} bytes, compress={info.compress_type}")
        if abi not in ("arm64-v8a", "x86_64"):
            continue
        data = zf.read(info.filename)
        if data[:4] != b"\x7fELF" or data[4] != 2:
            raise SystemExit(f"{info.filename} is not a 64-bit ELF")
        e_phoff = struct.unpack_from("<Q", data, 32)[0]
        e_phentsize, e_phnum = struct.unpack_from("<HH", data, 54)
        aligns = []
        for i in range(e_phnum):
            off = e_phoff + i * e_phentsize
            p_type, _, _, _, _, _, _, p_align = struct.unpack_from("<IIQQQQQQ", data, off)
            if p_type == 1:  # PT_LOAD
                aligns.append(p_align)
        print(f"    PT_LOAD aligns={aligns}")
        if not aligns or any(a < 16384 for a in aligns):
            raise SystemExit(f"16KB alignment check failed for {info.filename}: {aligns}")
print("APK verification passed.")
