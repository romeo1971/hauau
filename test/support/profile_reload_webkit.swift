// Pixel check for the loopback /my-profile fixture in app_navigation_browser.test.cjs.
// Use an isolated, temporary WebKit store. Only synthetic content is rendered.
import AppKit
import WebKit

guard let address = URL(string: CommandLine.arguments[1]),
      address.scheme == "http", address.host == "127.0.0.1",
      address.path == "/", address.query == "case=profile" else { exit(2) }

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 498, height: 790), configuration: config)
let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.alphaValue = 0
window.contentView = view

final class ProfileSnapshot: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController,
        didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "127.0.0.1",
              let regions = message.body as? [String: [Double]] else {
            replyHandler(nil, "Unexpected WebKit fixture")
            return
        }
        view.takeSnapshot(with: nil) { image, _ in
            guard let data = image?.tiffRepresentation, let pixels = NSBitmapImageRep(data: data) else {
                replyHandler(nil, "No WebKit snapshot")
                return
            }
            let scale = Double(pixels.pixelsWide) / view.bounds.width
            for (name, box) in regions {
                guard box.count == 4 else { replyHandler(nil, "Missing " + name); return }
                let rect = box.map { Int(($0 * scale).rounded()) }
                var visible = 0
                for y in stride(from: max(0, rect[1]), to: min(pixels.pixelsHigh, rect[3]), by: 2) {
                    for x in stride(from: max(0, rect[0]), to: min(pixels.pixelsWide, rect[2]), by: 2) {
                        guard let color = pixels.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                        if name == "photo" {
                            if color.greenComponent > 0.75 && color.redComponent < 0.3 { visible += 1 }
                        } else if color.redComponent > 0.35 && color.greenComponent > 0.35 { visible += 1 }
                    }
                }
                if visible < 12 { replyHandler(nil, "Blank WebKit region " + name); return }
            }
            let width = Int(view.bounds.width)
            if width == 498 || width == 390 {
                window.setContentSize(NSSize(width: width == 498 ? 390 : 900, height: 790))
            }
            replyHandler(width, nil)
        }
    }
}

let observer = ProfileSnapshot()
config.userContentController.addScriptMessageHandler(observer, contentWorld: .page, name: "profileFrame")
// A transparent, non-activating surface allows WebKit to deliver frames in the background.
window.ignoresMouseEvents = true
window.hasShadow = false
window.orderBack(nil)
view.load(URLRequest(url: address))
DispatchQueue.main.asyncAfter(deadline: .now() + 22) { exit(2) }
app.run()
