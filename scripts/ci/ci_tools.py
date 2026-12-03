#!/usr/bin/env python3
"""CI helpers.
  ci_tools.py pick-simulator          print UDID=... RUNTIME=... of an iPhone simulator on the newest iOS 26+ runtime
  ci_tools.py check-report REPORT     PASS/FAIL table from the report the app wrote on the simulator (exit 1 on FAIL)
  ci_tools.py summary                 write ci-out/BUILD-SUMMARY.md (run page + release notes)
"""
import json
import os
import pathlib
import subprocess
import sys


def sh(*args):
    return subprocess.check_output(args, text=True)


# ---------------------------------------------------------------- pick-simulator
def pick_simulator():
    runtimes = json.loads(sh('xcrun', 'simctl', 'list', '-j', 'runtimes'))['runtimes']

    def major(r):
        try:
            return int(str(r.get('version', '0')).split('.')[0])
        except ValueError:
            return 0

    cands = [r for r in runtimes if r.get('isAvailable') and str(r.get('name', '')).startswith('iOS') and major(r) >= 26]
    if not cands:
        print('NO_IOS26_RUNTIME')
        return 3
    cands.sort(key=lambda r: [int(x) for x in str(r['version']).split('.') if x.isdigit()])
    rt = cands[-1]
    devices = json.loads(sh('xcrun', 'simctl', 'list', '-j', 'devices', 'available'))['devices'].get(rt['identifier'], [])
    iphones = [d for d in devices if d['name'].startswith('iPhone')]
    pro = [d for d in iphones if 'Pro' in d['name'] and 'Max' not in d['name']] or iphones
    if pro:
        print('UDID=' + pro[0]['udid'])
        print('RUNTIME=' + str(rt['version']))
        return 0
    types = json.loads(sh('xcrun', 'simctl', 'list', '-j', 'devicetypes'))['devicetypes']
    dts = [d for d in types if d['name'].startswith('iPhone') and 'Pro' in d['name'] and 'Max' not in d['name']]
    if not dts:
        print('NO_DEVICETYPE')
        return 4
    udid = sh('xcrun', 'simctl', 'create', 'LGTest', dts[-1]['identifier'], rt['identifier']).strip()
    print('UDID=' + udid)
    print('RUNTIME=' + str(rt['version']))
    return 0


# ---------------------------------------------------------------- check-report
def check_report(path):
    r = json.load(open(path))
    rows = []

    def add(ok, what, detail=''):
        rows.append(('PASS' if ok else 'FAIL', what, detail))

    def info(what, detail=''):
        rows.append(('INFO', what, detail))

    major = int(str(r.get('iosVersion', '0')).split('.')[0] or 0)
    add(major >= 26, 'Simulator runs iOS 26+ (needed for system Liquid Glass)', r.get('iosVersion', '?'))
    add(r.get('nativeTabsActive') is True, 'SwiftUI TabView path is active (not the fallback)')
    add(r.get('tabBarFound') is True, 'A real UITabBar exists in the view hierarchy', r.get('tabBarClass', 'not found'))
    items = r.get('tabBarItems', [])
    add(items == ['Home', 'Study', 'Practice', 'Planner'], 'System tab bar has the 4 tabs in order', ' | '.join(items))
    add(r.get('tabBarHidden') is False, 'System tab bar is visible', r.get('tabBarFrame', ''))
    info('Web view parent chain (view controllers)', ' > '.join(r.get('bridgeParentChain', [])))
    glass = [v for v in r.get('viewsOfInterest', []) if 'Glass' in v.get('class', '') or 'Glass' in str(v.get('effect', ''))]
    info('Glass-related views found', ', '.join(sorted({v['class'] + ('/' + str(v.get('effect')) if v.get('effect') else '') for v in glass})) or 'none reported')

    steps = r.get('selfTest', [])
    add(len(steps) == 5, 'Self-test ran all 5 steps', str(len(steps)))
    for s in steps:
        if 'moduleOK' in s:
            add(s.get('moduleOK') is True and s.get('selectionOK') is True, 'Sync: ' + s['step'],
                f"module={s.get('module')} selection={s.get('selection')}")
        add(s.get('htmlBarPresent') is False, 'HTML bottom bar absent @ ' + s['step'])
    add(r.get('selfTestNoReload') is True, 'Web view never reloaded while switching tabs (same boot id)')
    if steps:
        last = steps[-1]
        pad = last.get('contentPaddingBottom', -1)
        add(isinstance(pad, (int, float)) and pad >= 60, 'Page content clears the tab bar (bottom padding)',
            f"{pad}px, --safe-bottom={last.get('safeBottomCSS')}, --safe-top={last.get('safeTopCSS')}")
    info('Insets (host / effective)', f"{r.get('hostSafeInsets')} / {r.get('effectiveInsets')}")
    info('Messages the page sent to Swift', ', '.join(r.get('messagesFromWeb', [])[:12]))

    print('| Result | Check | Detail |\n|---|---|---|')
    for a, b, c in rows:
        print('| %s | %s | %s |' % (a, b, str(c).replace('|', '/')))
    fails = [x for x in rows if x[0] == 'FAIL']
    print('\n**%d OK, %d FAIL**' % (len(rows) - len(fails), len(fails)))
    return 1 if fails else 0


# ---------------------------------------------------------------- summary
def summary():
    out = pathlib.Path('ci-out')
    out.mkdir(exist_ok=True)
    native = os.environ.get('NATIVE_OUTCOME', '')
    verify = os.environ.get('VERIFY_OUTCOME', '')
    fallback = os.environ.get('FALLBACK_OUTCOME', '')
    status = (out / 'verify-status.txt').read_text().strip() if (out / 'verify-status.txt').exists() else 'not run'

    L = ['# Study Dashboard — iOS build summary', '']
    if native == 'success':
        L += ['## Variant built: **NATIVE system Liquid Glass tab bar** (SwiftUI TabView)',
              'File: `StudyDashboard-native-tabs-unsigned.ipa` (unsigned, re-sign with your tool).', '',
              'On iOS 26+ the tab bar is drawn by iOS. On iOS < 26 the app falls back to the HTML tab bar automatically.', '',
              '## Simulator verification (iOS 26 simulator — NOT your device)',
              'Status: `%s` — step outcome: `%s`' % (status, verify), '']
        if (out / 'verify-result.md').exists():
            L += [(out / 'verify-result.md').read_text(), '']
        else:
            L += ['No verification table was produced. See the `build-logs` artifact.', '']
    elif fallback == 'success':
        L += ['## Variant built: **FALLBACK — HTML tab bar** (the native build FAILED)',
              'File: `StudyDashboard-web-nav-unsigned.ipa`.', '',
              'The native SwiftUI build did not compile/package. Open the `build-logs` artifact → `build-native-device.log`',
              'and send me the first `error:` lines.', '']
    else:
        L += ['## Both builds FAILED', 'Open the `build-logs` artifact and send me the first `error:` lines.', '']
    L += ['Screenshots (if any) are in the `native-verification` artifact.']
    text = '\n'.join(L)
    (out / 'BUILD-SUMMARY.md').write_text(text)
    gh = os.environ.get('GITHUB_STEP_SUMMARY')
    if gh:
        with open(gh, 'a') as f:
            f.write(text + '\n')
    print(text)
    return 0


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'pick-simulator':
        sys.exit(pick_simulator())
    if cmd == 'check-report' and len(sys.argv) > 2:
        sys.exit(check_report(sys.argv[2]))
    if cmd == 'summary':
        sys.exit(summary())
    print(__doc__)
    sys.exit(2)
