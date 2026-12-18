// Puts the people in a photo on another background, offline, with Apple Vision (macOS 12+).
//   cutout photo.jpg background.png out.jpg      exit 2 = no person found
// Build: see README "Photo background".
import CoreImage
import Foundation
import Vision

func fail(_ msg: String, _ code: Int32 = 1) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(code)
}
let args = CommandLine.arguments
guard args.count == 4 else { fail("usage: cutout photo.jpg background.png out.jpg") }
guard let photo = CIImage(contentsOf: URL(fileURLWithPath: args[1])),
      let backdrop = CIImage(contentsOf: URL(fileURLWithPath: args[2])) else { fail("cannot read the images") }
let size = photo.extent.size
// No colour management: blend in sRGB, so edges and colours match the source files
let context = CIContext(options: [.workingColorSpace: NSNull()])

let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = .accurate
request.outputPixelFormat = kCVPixelFormatType_OneComponent8
do { try VNImageRequestHandler(ciImage: photo).perform([request]) } catch { fail("segmentation: \(error)") }
guard let buffer = request.results?.first?.pixelBuffer else { fail("no mask", 2) }
var mask = CIImage(cvPixelBuffer: buffer)

// Average of the mask = share of the frame covered by people
var mean = [UInt8](repeating: 0, count: 4)
context.render(mask.applyingFilter("CIAreaAverage", parameters: [kCIInputExtentKey: CIVector(cgRect: mask.extent)]),
               toBitmap: &mean, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: nil)
guard mean[0] >= 8 else { fail("no person found", 2) }  // under ~3 %

mask = mask.transformed(by: .init(scaleX: size.width / mask.extent.width, y: size.height / mask.extent.height))
    .applyingFilter("CIColorControls", parameters: [kCIInputContrastKey: 1.25, kCIInputBrightnessKey: -0.06])  // tighter edge, less of the old background
    .applyingFilter("CIColorClamp")  // a mask below 0 or above 1 would shift the colours

let fill = max(size.width / backdrop.extent.width, size.height / backdrop.extent.height)  // background: cover, centred
var back = backdrop.transformed(by: .init(scaleX: fill, y: fill))
back = back.transformed(by: .init(translationX: (size.width - back.extent.width) / 2 - back.extent.minX,
                                  y: (size.height - back.extent.height) / 2 - back.extent.minY))

let out = photo.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: back, kCIInputMaskImageKey: mask]).cropped(to: photo.extent)
do {
    try context.writeJPEGRepresentation(of: out, to: URL(fileURLWithPath: args[3]), colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
                                        options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.92])
} catch { fail("write: \(error)") }
