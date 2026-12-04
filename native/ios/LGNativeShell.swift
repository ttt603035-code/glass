//
//  LGNativeShell.swift
//  Study Dashboard — native iOS 26 Liquid Glass tab bar around the existing Capacitor WKWebView.
//
//  Architecture
//  ------------
//  LGRootViewController            (Main.storyboard initial view controller; replaces CAPBridgeViewController)
//    ├─ iOS 26+  : UIHostingController( SwiftUI TabView )      <- the SYSTEM tab bar, drawn by iOS (Liquid Glass)
//    │               Tab Home / Study / Practice / Planner
//    │                 each tab's content = LGTabHostViewController, which adopts the ONE shared web view
//    └─ iOS < 26 : the web view directly; the HTML tab bar from nav-shell.js stays in use (fallback)
//
//  There is exactly one CAPBridgeViewController (LGBridgeViewController) for the whole app. Switching tabs
//  re-parents its view into the newly visible tab's host; the WKWebView object, its JavaScript state and
//  its page are never recreated, so nothing reloads.
//
//  Web <-> native
//    web -> native : window.webkit.messageHandlers.lgNative.postMessage({type:'group', group:'practice'})
//                    {type:'ready'} (page finished starting; native answers with the real safe-area insets)
//                    {type:'theme', color:'#D8C8D8'} (the app's accent colour; tints the system tab bar)
//    native -> web : window.__lgShell.goNative('practice'), window.__lgSetInsets(top,right,bottom,left)
//
//  No Swift knowledge is needed to build this: scripts/install-native-tabs.sh wires it into the Xcode project.
//

import UIKit
import SwiftUI
import WebKit
import Capacitor

// MARK: - Tabs

enum LGTab: String, CaseIterable, Hashable {
    case home, study, practice, planner

    var title: String {
        switch self {
        case .home: return "Home"
        case .study: return "Study"
        case .practice: return "Practice"
        case .planner: return "Planner"
        }
    }

    var symbol: String {
        switch self {
        case .home: return "house"
        case .study: return "book"
        case .practice: return "checklist"
        case .planner: return "calendar"
        }
    }
}

// MARK: - Selection model (native <-> web without feedback loops)

final class LGTabModel: ObservableObject {
    static let shared = LGTabModel()

    @Published var selection: LGTab = .home

    /// Accent colour chosen in the app (Settings > Appearance), as a hex string. nil = the system default (blue).
    @Published var tintHex: String?

    func setTint(_ hex: String) {
        let h = hex.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard h != tintHex else { return }
        tintHex = h
    }

    /// The tab the WEB side just asked for. When SwiftUI reports that same change back we must not send it to the page again.
    private var pendingFromWeb: LGTab?

    func selectFromWeb(_ tab: LGTab) {
        guard selection != tab else { return }
        pendingFromWeb = tab
        selection = tab
    }

    /// Called from the SwiftUI TabView whenever `selection` changes.
    func selectionDidChange(_ tab: LGTab) {
        if pendingFromWeb == tab {
            pendingFromWeb = nil
            return
        }
        pendingFromWeb = nil
        LGWebStore.shared.goInWeb(tab)
    }
}

// MARK: - The one shared web view

final class LGWebStore {
    static let shared = LGWebStore()

    /// Decided once, before the bridge is created: true only when the system TabView is on screen.
    var nativeTabsActive = false

    lazy var bridge: LGBridgeViewController = LGBridgeViewController()

    var webView: WKWebView? { return bridge.webView }

    private var lastInsets = UIEdgeInsets.zero
    private var insetsKnown = false

    /// Move the (single) bridge view controller into `host`. Idempotent.
    func attach(to host: UIViewController) {
        let b = bridge
        if b.parent === host { return }
        if b.parent != nil {
            b.willMove(toParent: nil)
            b.view.removeFromSuperview()
            b.removeFromParent()
        }
        host.addChild(b)
        b.view.frame = host.view.bounds
        b.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.view.addSubview(b.view)
        b.didMove(toParent: host)
        if nativeTabsActive { pushInsets(effectiveInsets(for: host)) }
    }

    /// Tell the page the real safe-area insets (status bar / island + system tab bar + home indicator).
    func pushInsets(_ insets: UIEdgeInsets) {
        guard nativeTabsActive else { return }      // fallback mode: leave env(safe-area-inset-*) alone
        if insetsKnown && insets == lastInsets { return }
        insetsKnown = true
        lastInsets = insets
        sendInsets()
    }

    /// Safe-area insets of `host`, widened by the real position of the system tab bar
    /// (bottom bar on iPhone, top bar on iPad), so the page can never end up underneath it.
    func effectiveInsets(for host: UIViewController) -> UIEdgeInsets {
        var i = host.view.safeAreaInsets
        if let window = host.view.window, let tb = findTabBar(in: window), !tb.isHidden, tb.alpha > 0.01 {
            let r = tb.convert(tb.bounds, to: host.view)
            if r.height > 1 {
                if r.midY > host.view.bounds.midY {
                    i.bottom = max(i.bottom, host.view.bounds.maxY - r.minY)
                } else {
                    i.top = max(i.top, r.maxY - host.view.bounds.minY)
                }
            }
        }
        return i
    }

    func findTabBar(in view: UIView) -> UITabBar? {
        if let tb = view as? UITabBar { return tb }
        for sub in view.subviews {
            if let found = findTabBar(in: sub) { return found }
        }
        return nil
    }

    func resendInsets() {
        if insetsKnown { sendInsets() }
    }

    private func sendInsets() {
        let i = lastInsets
        let js = "window.__lgSetInsets&&window.__lgSetInsets(\(i.top),\(i.right),\(i.bottom),\(i.left))"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    func goInWeb(_ tab: LGTab) {
        let js = "window.__lgShell&&window.__lgShell.goNative&&window.__lgShell.goNative('\(tab.rawValue)')"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }
}

// MARK: - Capacitor bridge view controller (documented extension point: CAPBridgeViewController subclass)

final class LGBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()   // webView and bridge exist; the page has not started loading yet
        guard let ucc = webView?.configuration.userContentController else { return }
        ucc.add(LGScriptHandler(), name: "lgNative")

        var js = "window.__lgBootId=String(Date.now())+'-'+Math.random();"
        if LGWebStore.shared.nativeTabsActive {
            js += "window.__lgNativeTabs=true;document.documentElement.classList.add('lg-native-tabs');"
        }
        ucc.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
}

final class LGScriptHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "group":
            if let g = body["group"] as? String, let tab = LGTab(rawValue: g) {
                LGTabModel.shared.selectFromWeb(tab)
            }
        case "ready":
            LGWebStore.shared.resendInsets()
        case "theme":
            if let hex = body["color"] as? String {
                LGTabModel.shared.setTint(hex)
            }
        default:
            break
        }
        LGDiagnostics.shared.noteMessage(type: type, body: body)
    }
}

// MARK: - Theme colour

extension UIColor {
    /// "#RRGGBB" (or "RRGGBB"); nil for anything else. Pure ASCII parsing — no scanner, no locale surprises.
    convenience init?(lgHex: String) {
        var s = lgHex.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6 else { return nil }
        var v: UInt32 = 0
        var ok = true
        for ch in s.unicodeScalars {
            guard let d = ch.hexDigitValue, d < 16 else { ok = false; break }
            v = v << 4 | UInt32(d)
        }
        guard ok else { return nil }
        self.init(red: CGFloat((v >> 16) & 0xFF) / 255.0,
                  green: CGFloat((v >> 8) & 0xFF) / 255.0,
                  blue: CGFloat(v & 0xFF) / 255.0,
                  alpha: 1.0)
    }
}

// MARK: - One tab's container (hosts the shared web view while its tab is visible)

final class LGTabHostViewController: UIViewController {
    // NOTE: not called `tab` — iOS 18+ UIViewController already has `var tab: UITab?`, which cannot be overridden by an LGTab.
    let lgTab: LGTab

    init(tab: LGTab) {
        self.lgTab = tab
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        LGWebStore.shared.attach(to: self)       // only the tab that is about to be visible takes the web view
    }

    private func refreshInsets() {
        let store = LGWebStore.shared
        if store.bridge.parent === self {
            store.pushInsets(store.effectiveInsets(for: self))
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        refreshInsets()
        // the system tab bar may finish its own layout slightly after ours
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.refreshInsets() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        refreshInsets()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        refreshInsets()
    }
}

struct LGWebTab: UIViewControllerRepresentable {
    let tab: LGTab

    func makeUIViewController(context: Context) -> LGTabHostViewController {
        return LGTabHostViewController(tab: tab)
    }

    func updateUIViewController(_ uiViewController: LGTabHostViewController, context: Context) {}
}

// MARK: - SwiftUI TabView (system tab bar; Liquid Glass comes from the iOS 26 system, not from custom drawing)

@available(iOS 26.0, *)
struct LGTabRoot: View {
    @ObservedObject var model: LGTabModel

    private var tint: Color? {
        guard let hex = model.tintHex, let c = UIColor(lgHex: hex) else { return nil }
        return Color(uiColor: c)
    }

    var body: some View {
        let root = TabView(selection: $model.selection) {
            Tab(LGTab.home.title, systemImage: LGTab.home.symbol, value: LGTab.home) {
                LGWebTab(tab: .home).ignoresSafeArea()
            }
            Tab(LGTab.study.title, systemImage: LGTab.study.symbol, value: LGTab.study) {
                LGWebTab(tab: .study).ignoresSafeArea()
            }
            Tab(LGTab.practice.title, systemImage: LGTab.practice.symbol, value: LGTab.practice) {
                LGWebTab(tab: .practice).ignoresSafeArea()
            }
            Tab(LGTab.planner.title, systemImage: LGTab.planner.symbol, value: LGTab.planner) {
                LGWebTab(tab: .planner).ignoresSafeArea()
            }
        }
        .tabViewStyle(.tabBarOnly)               // the HTML sidebar stays the only sidebar (no system sidebar toggle)
        .tabBarMinimizeBehavior(.never)          // the page scrolls inside an HTML element, which iOS cannot observe
        .onChange(of: model.selection) { _, newValue in
            model.selectionDidChange(newValue)
        }
        // The system tab bar follows the app's accent colour (sent by nav-shell.js as {type:'theme'}).
        // Color? is a View, so a nil tint is simply an empty modifier and the system blue stays in use.
        if let tint = tint {
            root.tint(tint)
        } else {
            root
        }
    }
}

// MARK: - Root view controller (Main.storyboard's initial view controller)

final class LGRootViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let forceFallback = ProcessInfo.processInfo.arguments.contains("-lgNoNativeTabs")
        if #available(iOS 26.0, *), !forceFallback {
            LGWebStore.shared.nativeTabsActive = true        // must be set before the bridge is created
            let host = UIHostingController(rootView: LGTabRoot(model: LGTabModel.shared))
            addChild(host)
            host.view.frame = view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(host.view)
            host.didMove(toParent: self)
        } else {
            // iOS < 26: no system Liquid Glass tab bar exists. Show the web view directly; the HTML bar stays.
            LGWebStore.shared.nativeTabsActive = false
            LGWebStore.shared.attach(to: self)
        }
        LGDiagnostics.shared.start(root: self)
    }
}

// MARK: - Diagnostics / self-test (only active with launch arguments -lgDiag / -lgSelfTest; used by CI)

final class LGDiagnostics {
    static let shared = LGDiagnostics()

    private var messages: [String] = []
    private var enabled: Bool { return ProcessInfo.processInfo.arguments.contains("-lgDiag") }
    private var wantsSelfTest: Bool { return ProcessInfo.processInfo.arguments.contains("-lgSelfTest") }

    func noteMessage(type: String, body: [String: Any]) {
        guard enabled else { return }
        let detail = (body["group"] as? String) ?? (body["color"] as? String) ?? ""
        messages.append("\(type):\(detail)")
    }

    func start(root: UIViewController) {
        guard enabled else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self, weak root] in
            guard let self = self, let root = root else { return }
            var report = self.snapshot(root: root)
            if self.wantsSelfTest {
                self.runSelfTest { steps in
                    report["selfTest"] = steps
                    let boots = Set(steps.compactMap { $0["boot"] as? String })
                    report["selfTestNoReload"] = (boots.count == 1)
                    self.write(report)
                }
            } else {
                self.write(report)
            }
        }
    }

    // View hierarchy + web view facts
    private func snapshot(root: UIViewController) -> [String: Any] {
        var report: [String: Any] = [:]
        let os = ProcessInfo.processInfo.operatingSystemVersion
        report["iosVersion"] = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
        report["nativeTabsActive"] = LGWebStore.shared.nativeTabsActive
        report["tint"] = LGTabModel.shared.tintHex ?? ""
        report["messagesFromWeb"] = messages

        var hits: [[String: Any]] = []
        var tabBar: UITabBar?
        if let window = root.view.window {
            scan(window, depth: 0, hits: &hits, tabBar: &tabBar)
        }
        report["viewsOfInterest"] = hits
        report["tabBarFound"] = (tabBar != nil)
        if let tb = tabBar {
            report["tabBarClass"] = NSStringFromClass(type(of: tb))
            report["tabBarFrame"] = NSCoder.string(for: tb.frame)
            report["tabBarHidden"] = tb.isHidden
            report["tabBarItems"] = (tb.items ?? []).map { $0.title ?? "" }
            report["tabBarSelected"] = tb.selectedItem?.title ?? ""
        }

        let store = LGWebStore.shared
        if let wv = store.webView {
            report["webViewFrame"] = NSCoder.string(for: wv.frame)
            report["webViewSafeInsets"] = NSCoder.string(for: wv.safeAreaInsets)
            report["webViewSuperview"] = wv.superview.map { NSStringFromClass(type(of: $0)) } ?? "none"
        }
        if let host = store.bridge.parent {
            report["hostSafeInsets"] = NSCoder.string(for: host.view.safeAreaInsets)
            report["effectiveInsets"] = NSCoder.string(for: store.effectiveInsets(for: host))
        }
        var chain: [String] = []
        var vc: UIViewController? = store.bridge.parent
        while let v = vc {
            chain.append(NSStringFromClass(type(of: v)))
            vc = v.parent
        }
        report["bridgeParentChain"] = chain
        return report
    }

    private func scan(_ v: UIView, depth: Int, hits: inout [[String: Any]], tabBar: inout UITabBar?) {
        let name = NSStringFromClass(type(of: v))
        if tabBar == nil, let tb = v as? UITabBar { tabBar = tb }
        if name.contains("TabBar") || name.contains("Glass") || v is UIVisualEffectView {
            if hits.count < 60 {
                var entry: [String: Any] = ["class": name, "depth": depth, "frame": NSCoder.string(for: v.frame)]
                if let ve = v as? UIVisualEffectView {
                    entry["effect"] = ve.effect.map { String(describing: type(of: $0)) } ?? "nil"
                }
                hits.append(entry)
            }
        }
        for s in v.subviews { scan(s, depth: depth + 1, hits: &hits, tabBar: &tabBar) }
    }

    // Native -> web and web -> native, using the real TabView selection and the real page
    private func runSelfTest(done: @escaping ([[String: Any]]) -> Void) {
        var out: [[String: Any]] = []
        let model = LGTabModel.shared
        let wv = LGWebStore.shared.webView
        let practice = ["quiz", "reading", "progress_check", "review", "translation_journal"]

        func after(_ seconds: Double, _ f: @escaping () -> Void) {
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: f)
        }
        func probe(_ label: String, modules: [String]?, selection: LGTab?, next: @escaping () -> Void) {
            let js = "JSON.stringify({m: appState.currentModule, boot: window.__lgBootId, nav: !!document.getElementById('lgNav'), cls: document.documentElement.className, sb: getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom').trim(), st: getComputedStyle(document.documentElement).getPropertyValue('--safe-top').trim(), pad: parseFloat(getComputedStyle(document.querySelector('.content')).paddingBottom)})"
            wv?.evaluateJavaScript(js) { result, error in
                var rec: [String: Any] = ["step": label, "selection": model.selection.rawValue]
                if let s = result as? String,
                   let d = s.data(using: .utf8),
                   let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] {
                    rec["module"] = (o["m"] as? String) ?? ""
                    rec["boot"] = (o["boot"] as? String) ?? ""
                    rec["htmlBarPresent"] = (o["nav"] as? Bool) ?? false
                    rec["htmlClass"] = (o["cls"] as? String) ?? ""
                    rec["safeBottomCSS"] = (o["sb"] as? String) ?? ""
                    rec["safeTopCSS"] = (o["st"] as? String) ?? ""
                    rec["contentPaddingBottom"] = (o["pad"] as? Double) ?? -1
                    if let list = modules, let m = o["m"] as? String { rec["moduleOK"] = list.contains(m) }
                } else {
                    rec["jsError"] = error?.localizedDescription ?? "no result"
                }
                if let sel = selection { rec["selectionOK"] = (model.selection == sel) }
                out.append(rec)
                next()
            }
        }

        probe("initial", modules: nil, selection: nil) {
            model.selection = .practice                                   // native -> web
            after(1.5) {
                probe("native->web: Practice", modules: practice, selection: .practice) {
                    wv?.evaluateJavaScript("switchModule('weekly_planner')", completionHandler: nil)   // web -> native
                    after(1.5) {
                        probe("web->native: Weekly Planner", modules: ["weekly_planner"], selection: .planner) {
                            model.selection = .study
                            after(1.5) {
                                probe("native->web: Study", modules: ["resources"], selection: .study) {
                                    model.selection = .home
                                    after(1.5) {
                                        probe("native->web: Home", modules: ["home"], selection: .home) {
                                            done(out)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func write(_ report: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) else {
            NSLog("LG-NATIVE-REPORT could not serialise report")
            return
        }
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? data.write(to: dir.appendingPathComponent("lg-native-report.json"), options: .atomic)
        NSLog("LG-NATIVE-REPORT %@", String(data: data, encoding: .utf8) ?? "")
    }
}
