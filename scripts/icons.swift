// Regenerate the packaging assets on a Mac after changing the workspace logo.
import AppKit

let html = try String(contentsOfFile: "ui/desk.html", encoding: .utf8)
let logo = html.components(separatedBy: "class=\"logo\"")[1].components(separatedBy: ">").dropFirst().joined(separator: ">").components(separatedBy: "</svg")[0]
func render(_ size: Int, tile: Bool) throws {
    let background = tile ? "<rect x=\"-7\" y=\"-9.5\" width=\"52\" height=\"52\" rx=\"12\" fill=\"#ffffff\"/>" : ""
    let view = tile ? "-13 -15.5 64 64" : "0 -2.5 38 38"
    let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"\(size)\" height=\"\(size)\" viewBox=\"\(view)\">\(background)\(logo)</svg>"
    let image = NSImage(data: Data(svg.utf8))!
    let pixels = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: pixels)
    image.draw(in: NSRect(x: 0, y: 0, width: size, height: size))
    NSGraphicsContext.restoreGraphicsState()
    let name = tile ? "mac" : "span-\(size)"
    try pixels.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "assets/\(name).png"))
}
for size in [16, 24, 32, 44, 48, 50, 64, 128, 150, 256] { try render(size, tile: false) }
try render(1024, tile: true)
