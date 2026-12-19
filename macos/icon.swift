import AppKit

let svg = NSImage(contentsOfFile: CommandLine.arguments[1])!
let output = URL(fileURLWithPath: CommandLine.arguments[2])

// Each ICNS record holds a four-byte type, a big-endian total length and its payload.
func record(_ type: String, _ payload: Data) -> Data {
    var length = UInt32(payload.count + 8).bigEndian
    return Data(type.utf8) + Data(bytes: &length, count: 4) + payload
}

var icons = Data()
let sizes = [("ic11", 32), ("ic12", 64), ("ic07", 128), ("ic13", 256),
             ("ic08", 256), ("ic14", 512), ("ic09", 512), ("ic10", 1024)]
for (type, pixels) in sizes {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
                                  bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                  colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let padding = (CGFloat(pixels) * 0.09).rounded()
    let bounds = NSRect(x: 0, y: 0, width: pixels, height: pixels)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    svg.draw(in: bounds.insetBy(dx: padding, dy: padding))
    NSGraphicsContext.restoreGraphicsState()
    icons += record(type, bitmap.representation(using: .png, properties: [:])!)
}
try record("icns", icons).write(to: output)
