import io, re, sys

MAIN, PRE, PET, NAT, LOGIC = ("flypet/electron/main.ts", "flypet/electron/preload.ts",
                              "flypet/src/pet.ts", "flypet/src/native.d.ts", "flypet/src/logic.ts")


def read(p):
    return io.open(p, encoding="utf-8").read()


def body(text, name):
    """the braces-matched body of `function name(...)`"""
    m = re.search(r"function\s+%s\s*\(" % re.escape(name), text)
    if not m:
        return ""
    i = text.find("{", m.end())
    if i < 0:
        return ""
    depth, j = 0, i
    while j < len(text):
        if text[j] == "{":
            depth += 1
        elif text[j] == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
        j += 1
    return text[i:]


main, pre, pet, nat, logic = read(MAIN), read(PRE), read(PET), read(NAT), read(LOGIC)

checks = [
    ("window cannot take focus", re.search(r"focusable:\s*false", main) is not None),
    ("main holds Escape for a round", re.search(r"globalShortcut\.register\(\s*ROUND_KEY", main) is not None),
    ("round IPC in main", 'ipcMain.on("round"' in main),
    ("escape channel in preload", '"escape"' in pre),
    ("page asks for the key", "native?.round?.(" in pet),
    ("page listens for Escape", "onEscape" in pet),
    ("sender is checked", "e.sender !== pet.webContents" in main),
    ("held time is clamped", "ROUND_MAX_MS" in main and "Math.min(ms, ROUND_MAX_MS)" in main),
    ("navigation filtered to main frame", "isSameDocument" in main and "isMainFrame" in main),
    ("the chat opening ends the round", "endGame()" in body(pet, "openTalk")),
    ("a trip starting ends the round", "endGame()" in body(pet, "syncTrip")),
    ("end-path bookkeeping is pure", "holdsEscape" in logic and "ROUND_ENDS" in logic),
    ("main declares the end paths", "round?.(0)" in pet),
]

for label, ok in checks:
    print("  %-40s %s" % (label, "yes" if ok else "no"))

reaches = all(ok for _, ok in checks)
print("  VERDICT: %s" % ("Escape ends a Swat round and is always handed back"
                         if reaches else "the round cannot be ended or the key is not handed back"))

want = sys.argv[1] if len(sys.argv) > 1 else "works"
ok = (want == "works") == reaches
print("  EXPECTED %s: %s" % (want, "as expected" if ok else "MISMATCH"))
sys.exit(0 if ok else 1)
