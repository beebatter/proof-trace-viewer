// Local macOS host. A private pipe connects the window to its own loopback service.
import AppKit
import WebKit
import UniformTypeIdentifiers

final class Desk: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let process = Process()
    let input = Pipe()
    let output = Pipe()
    let web = WKWebView()
    var window: NSWindow!
    var base: URL?
    var partial = ""
    var quitting = false
    var downloads: [ObjectIdentifier: WKDownload] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x:0, y:0, width:1280, height:860),
                          styleMask:[.titled,.resizable,.closable,.miniaturizable], backing:.buffered, defer:false)
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width:640, height:480)
        window.title = "Proof Trace"
        window.setFrameAutosaveName("ProofTraceMain")
        if let area = window.screen?.visibleFrame, window.frame.height > area.height {
            window.setFrame(window.frame.intersection(area), display:false)
        }
        window.center()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        window.contentView = web
        let main = NSMenu()
        func group(_ title:String) -> NSMenu {
            let menu = NSMenu(title:title)
            let item = NSMenuItem()
            main.addItem(item)
            item.submenu = menu
            return menu
        }
        let app = group("Proof Trace")
        app.addItem(withTitle:"About Proof Trace", action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"Hide Proof Trace", action:#selector(NSApplication.hide(_:)), keyEquivalent:"h")
        app.addItem(withTitle:"Quit Proof Trace", action:#selector(NSApplication.terminate(_:)), keyEquivalent:"q")
        let file = group("Workbench")
        for (title, action, key) in [
            ("Choose a Problem", #selector(home), "1"),
            ("Add Local Problem…", #selector(addProblem), "o"),
            ("Open in Browser", #selector(openBrowser), "b"),
            ("Show Run History Folder", #selector(history), "j"),
            ("Reload", #selector(reloadPage), "r")
        ] {
            file.addItem(withTitle:title, action:action, keyEquivalent:key).target = self
        }
        let edit = group("Edit")
        for (word, action, key) in [("Undo","undo:","z"), ("Cut","cut:","x"), ("Copy","copy:","c"),
                                    ("Paste","paste:","v"), ("Select All","selectAll:","a")] {
            edit.addItem(withTitle:word, action:Selector(action), keyEquivalent:key)
        }
        let win = group("Window")
        win.addItem(withTitle:"Minimize", action:#selector(NSWindow.performMiniaturize(_:)), keyEquivalent:"m")
        win.addItem(withTitle:"Close", action:#selector(NSWindow.performClose(_:)), keyEquivalent:"w")
        NSApp.mainMenu = main
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        web.loadHTMLString("<style>body{font:16px -apple-system;background:#f1f4f8;color:#234d91;text-align:center;margin-top:20vh}</style>Starting Proof Trace…",baseURL:nil)
        start()
    }

    func start() {
        guard let resources = Bundle.main.resourceURL else { return }
        let host = resources.appendingPathComponent("local")
        process.executableURL = host.appendingPathComponent("bin/python3")
        process.arguments = ["-I", "-B", resources.appendingPathComponent("desktop.py").path]
        process.currentDirectoryURL = host
        process.environment = ["PATH":"/usr/bin:/bin", "HOME":NSHomeDirectory(),
                               "TMPDIR":NSTemporaryDirectory(), "LANG":"en_US.UTF-8"]
        process.standardOutput = output
        process.standardInput = input
        process.standardError = FileHandle.standardError
        output.fileHandleForReading.readabilityHandler = { [weak self] f in
            let data = f.availableData
            if data.isEmpty { f.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.receive(data) }
        }
        process.terminationHandler = { [weak self] p in
            DispatchQueue.main.async {
                if let desk = self, !desk.quitting {
                    desk.message("The local service exited (\(p.terminationStatus)). Reopen the app to start it again.")
                    NSApp.terminate(nil)
                }
            }
        }
        do { try process.run() }
        catch { message(error.localizedDescription); NSApp.terminate(nil) }
    }

    func receive(_ data:Data) {
        partial += String(decoding:data,as:UTF8.self)
        while let split=partial.firstIndex(of:"\n") {
            let line = String(partial[..<split])
            partial.removeSubrange(...split)
            guard let info = try? JSONSerialization.jsonObject(with:Data(line.utf8)) as? [String:Any] else {continue}
            if base == nil, let port = info["port"] as? Int, 1...65535 ~= port {
                base = URL(string:"http://127.0.0.1:\(port)/?view=examples")
                home()
            } else if info["added"] != nil {
                home()
            } else if let error = info["error"] as? String { message(error) }
        }
    }

    @objc func home() {
        if let url = base { web.load(URLRequest(url:url)) }
    }
    @objc func reloadPage() { web.reload() }
    @objc func history() {
        NSWorkspace.shared.open(URL(fileURLWithPath:NSHomeDirectory()).appendingPathComponent(".prooftrace/runs"))
    }
    @objc func openBrowser() {
        if let url = web.url, allowed(url) { NSWorkspace.shared.open(url) }
    }
    @objc func addProblem() {
        guard process.isRunning, base != nil else {return}
        let panel = NSOpenPanel()
        panel.title = "Add a Self-Contained TPTP Problem"
        panel.message = "Only select trusted .p or .tptp files. Use letters, numbers, dots, plus signs, hyphens, or underscores in filenames."
        panel.allowedContentTypes = ["p","tptp"].compactMap{UTType(filenameExtension:$0)}
        panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url {
            do {
                var data = try JSONSerialization.data(withJSONObject:["add":url.path])
                data.append(10)
                try input.fileHandleForWriting.write(contentsOf:data)
            } catch {message(error.localizedDescription)}
        }
    }
    func message(_ description:String) {
        let alert=NSAlert()
        alert.messageText="Proof Trace"
        alert.informativeText=description
        alert.runModal()
    }
    func allowed(_ url:URL) -> Bool {
        return base != nil && url.scheme=="http" && url.host=="127.0.0.1" && url.port==base?.port
    }
    func webView(_ webView:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        guard let url=action.request.url else { decisionHandler(.cancel);return }
        if action.shouldPerformDownload && url.scheme=="blob" { decisionHandler(.download); return }
        decisionHandler(allowed(url) || url.absoluteString=="about:blank" ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView, navigationAction:WKNavigationAction, didBecome download:WKDownload) {
        downloads[ObjectIdentifier(download)] = download
        download.delegate=self
    }
    func download(_ download:WKDownload, decideDestinationUsing response:URLResponse, suggestedFilename:String,
                  completionHandler:@escaping (URL?)->Void) {
        let save=NSSavePanel()
        save.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        save.beginSheetModal(for:window) { result in
            if result == .OK, let url=save.url, !FileManager.default.fileExists(atPath:url.path) {
                completionHandler(url)
            } else {
                self.downloads.removeValue(forKey:ObjectIdentifier(download))
                completionHandler(nil)
                if result == .OK {self.message("Choose a new filename. The existing file was not changed.")}
            }
        }
    }
    func downloadDidFinish(_ download:WKDownload) { downloads.removeValue(forKey:ObjectIdentifier(download)) }
    func download(_ download:WKDownload, didFailWithError error:Error, resumeData:Data?) {
        if downloads.removeValue(forKey:ObjectIdentifier(download)) != nil {message(error.localizedDescription)}
    }
    func webView(_ webView:WKWebView, runOpenPanelWith parameters:WKOpenPanelParameters, initiatedByFrame frame:WKFrameInfo,
                 completionHandler:@escaping ([URL]?)->Void) {
        guard let url=web.url,allowed(url) else {completionHandler(nil);return}
        let panel=NSOpenPanel()
        panel.allowsMultipleSelection=parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification:Notification) {
        quitting=true
        try? input.fileHandleForWriting.close()
        if process.isRunning {process.waitUntilExit()}
    }
}
let app=NSApplication.shared
let delegate=Desk()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
