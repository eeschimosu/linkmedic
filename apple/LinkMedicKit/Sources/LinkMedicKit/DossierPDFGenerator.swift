import CoreGraphics
import CoreText
import Foundation

/// Pure CoreGraphics + CoreText A4 PDF generator for ISP Escalation & Refund Dossiers.
/// Produces an identical, crisp vector PDF on both iOS and macOS with zero UI framework coupling.
public enum DossierPDFGenerator {
    public static func generatePDF(dossier: ISPDossierSummary) throws -> Data {
        let pageWidth: CGFloat = 595.28 // A4 points
        let pageHeight: CGFloat = 841.89
        var mediaBox = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)

        let data = NSMutableData()
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &mediaBox, nil)
        else {
            throw NSError(domain: "LinkMedicPDF", code: 1, userInfo: [NSLocalizedDescriptionKey: "Could not initialize PDF context"])
        }

        ctx.beginPDFPage(nil)
        drawPage(ctx: ctx, dossier: dossier, pageWidth: pageWidth, pageHeight: pageHeight)
        ctx.endPDFPage()
        ctx.closePDF()

        return data as Data
    }

    public static func writeTemporaryPDF(dossier: ISPDossierSummary) throws -> URL {
        let pdfData = try generatePDF(dossier: dossier)
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd-HHmm"
        f.timeZone = TimeZone(secondsFromGMT: 0)
        let safeProvider = dossier.isp.provider.replacingOccurrences(of: " ", with: "-")
        let filename = "LinkMedic-ISP-Dossier-\(safeProvider)-\(f.string(from: dossier.generatedAt)).pdf"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        try pdfData.write(to: url, options: .atomic)
        return url
    }

    private static func drawPage(ctx: CGContext, dossier: ISPDossierSummary, pageWidth: CGFloat, pageHeight: CGFloat) {
        let margin: CGFloat = 44
        let contentWidth = pageWidth - margin * 2

        let inkDark = CGColor(red: 0.051, green: 0.082, blue: 0.125, alpha: 1)
        let inkMuted = CGColor(red: 0.278, green: 0.333, blue: 0.412, alpha: 1)
        let cobalt = CGColor(red: 0.114, green: 0.306, blue: 0.847, alpha: 1)
        let emerald = CGColor(red: 0.020, green: 0.588, blue: 0.412, alpha: 1)
        let crimson = CGColor(red: 0.863, green: 0.149, blue: 0.149, alpha: 1)
        let panelBg = CGColor(red: 0.945, green: 0.957, blue: 0.973, alpha: 1)
        let hairline = CGColor(red: 0.847, green: 0.875, blue: 0.910, alpha: 1)
        let white = CGColor(red: 1, green: 1, blue: 1, alpha: 1)

        // Header dark obsidian telemetry bar
        let headerHeight: CGFloat = 92
        ctx.setFillColor(inkDark)
        ctx.fill(CGRect(x: 0, y: pageHeight - headerHeight, width: pageWidth, height: headerHeight))

        // Cobalt accent top rule
        ctx.setFillColor(cobalt)
        ctx.fill(CGRect(x: 0, y: pageHeight - 5, width: pageWidth, height: 5))

        drawText(
            ctx: ctx,
            text: "LinkMedic",
            fontName: "Helvetica-Bold",
            size: 22,
            color: white,
            rect: CGRect(x: margin, y: pageHeight - 44, width: 220, height: 28)
        )
        drawText(
            ctx: ctx,
            text: "ISP Escalation & Refund Evidence Dossier",
            fontName: "Helvetica",
            size: 11,
            color: CGColor(red: 0.78, green: 0.84, blue: 0.91, alpha: 1),
            rect: CGRect(x: margin, y: pageHeight - 66, width: 320, height: 18)
        )

        let iso = ISO8601DateFormatter()
        drawText(
            ctx: ctx,
            text: "Generated: \(iso.string(from: dossier.generatedAt))",
            fontName: "Helvetica",
            size: 9.5,
            color: CGColor(red: 0.78, green: 0.84, blue: 0.91, alpha: 1),
            rect: CGRect(x: pageWidth - margin - 210, y: pageHeight - 40, width: 210, height: 16)
        )
        drawText(
            ctx: ctx,
            text: "Account: \(dossier.isp.accountRef)",
            fontName: "Helvetica-Bold",
            size: 10,
            color: white,
            rect: CGRect(x: pageWidth - margin - 210, y: pageHeight - 58, width: 210, height: 16)
        )

        var cursorY = pageHeight - headerHeight - 24

        // Hardware & Line Metadata Panel
        let metaHeight: CGFloat = 70
        ctx.setFillColor(panelBg)
        ctx.fill(CGRect(x: margin, y: cursorY - metaHeight, width: contentWidth, height: metaHeight))
        ctx.setStrokeColor(hairline)
        ctx.setLineWidth(1)
        ctx.stroke(CGRect(x: margin, y: cursorY - metaHeight, width: contentWidth, height: metaHeight))

        let colW = contentWidth / 3
        let metaCols: [(String, String)] = [
            ("ISP / Site", "\(dossier.isp.provider) · \(dossier.siteName)"),
            ("Modem Hardware", "\(dossier.isp.modemModel) (\(dossier.isp.bridgeMode ? "Bridge Mode" : "Router Mode"))"),
            ("MAC / WAN Interfaces", "\(dossier.isp.modemMAC) · \(dossier.isp.primaryIface) / \(dossier.isp.backupLabel)")
        ]
        for (i, pair) in metaCols.enumerated() {
            let x = margin + CGFloat(i) * colW + 12
            drawText(ctx: ctx, text: pair.0, fontName: "Helvetica-Bold", size: 8.5, color: inkMuted, rect: CGRect(x: x, y: cursorY - 24, width: colW - 20, height: 14))
            drawText(ctx: ctx, text: pair.1, fontName: "Helvetica", size: 9.5, color: inkDark, rect: CGRect(x: x, y: cursorY - 54, width: colW - 20, height: 28))
        }
        cursorY -= (metaHeight + 18)

        // 4-metric KPI strip
        let kpiH: CGFloat = 54
        let kpiW = (contentWidth - 24) / 4
        let kpis: [(String, String, CGColor)] = [
            ("Verified Incidents", "\(dossier.totalIncidents)", inkDark),
            ("Silent Freezes (Link UP)", "\(dossier.silentFreezeCount)", crimson),
            ("Total Downtime", String(format: "%.1f min", dossier.totalDowntimeMinutes), inkDark),
            ("Est. SLA Credit", String(format: "EUR %.2f", dossier.estimatedCreditEUR), emerald)
        ]
        for (i, item) in kpis.enumerated() {
            let x = margin + CGFloat(i) * (kpiW + 8)
            ctx.setStrokeColor(hairline)
            ctx.stroke(CGRect(x: x, y: cursorY - kpiH, width: kpiW, height: kpiH))
            drawText(ctx: ctx, text: item.0, fontName: "Helvetica", size: 8.5, color: inkMuted, rect: CGRect(x: x + 10, y: cursorY - 20, width: kpiW - 16, height: 13))
            drawText(ctx: ctx, text: item.1, fontName: "Helvetica-Bold", size: 15, color: item.2, rect: CGRect(x: x + 10, y: cursorY - 44, width: kpiW - 16, height: 20))
        }
        cursorY -= (kpiH + 22)

        // Executive Forensic Summary
        drawText(ctx: ctx, text: "Executive Forensic Proof", fontName: "Helvetica-Bold", size: 12, color: inkDark, rect: CGRect(x: margin, y: cursorY - 16, width: contentWidth, height: 16))
        cursorY -= 22
        drawText(ctx: ctx, text: dossier.executiveSummary, fontName: "Helvetica", size: 9.8, color: inkDark, rect: CGRect(x: margin, y: cursorY - 56, width: contentWidth, height: 54))
        cursorY -= 66

        // Timestamped Incident Table
        drawText(ctx: ctx, text: "Timestamped Incident Ledger (UTC)", fontName: "Helvetica-Bold", size: 12, color: inkDark, rect: CGRect(x: margin, y: cursorY - 16, width: contentWidth, height: 16))
        cursorY -= 24

        // Table Header
        let rowH: CGFloat = 22
        ctx.setFillColor(inkDark)
        ctx.fill(CGRect(x: margin, y: cursorY - rowH, width: contentWidth, height: rowH))
        let cols: [(String, CGFloat, CGFloat)] = [
            ("Incident ID", margin + 6, 98),
            ("Start (UTC)", margin + 106, 102),
            ("Duration", margin + 210, 52),
            ("Carrier", margin + 264, 52),
            ("DNS", margin + 318, 46),
            ("Recovery Proof", margin + 366, contentWidth - 372)
        ]
        for (title, x, w) in cols {
            drawText(ctx: ctx, text: title, fontName: "Helvetica-Bold", size: 8.5, color: white, rect: CGRect(x: x, y: cursorY - 16, width: w, height: 12))
        }
        cursorY -= rowH

        let dateFmt = DateFormatter()
        dateFmt.dateFormat = "yyyy-MM-dd HH:mm"
        dateFmt.timeZone = TimeZone(secondsFromGMT: 0)

        for (idx, ev) in dossier.incidents.prefix(10).enumerated() {
            let itemH: CGFloat = 34
            if idx % 2 == 1 {
                ctx.setFillColor(panelBg)
                ctx.fill(CGRect(x: margin, y: cursorY - itemH, width: contentWidth, height: itemH))
            }
            ctx.setStrokeColor(hairline)
            ctx.setLineWidth(0.5)
            ctx.move(to: CGPoint(x: margin, y: cursorY - itemH))
            ctx.addLine(to: CGPoint(x: margin + contentWidth, y: cursorY - itemH))
            ctx.strokePath()

            drawText(ctx: ctx, text: ev.id, fontName: "Helvetica-Bold", size: 8, color: inkDark, rect: CGRect(x: cols[0].1, y: cursorY - 22, width: cols[0].2, height: 14))
            drawText(ctx: ctx, text: dateFmt.string(from: ev.startedAt), fontName: "Helvetica", size: 8, color: inkDark, rect: CGRect(x: cols[1].1, y: cursorY - 22, width: cols[1].2, height: 14))
            drawText(ctx: ctx, text: ev.durationFormatted, fontName: "Helvetica-Bold", size: 8, color: crimson, rect: CGRect(x: cols[2].1, y: cursorY - 22, width: cols[2].2, height: 14))
            drawText(ctx: ctx, text: ev.carrierStayedUp ? "UP" : "DOWN", fontName: "Helvetica-Bold", size: 8, color: ev.carrierStayedUp ? crimson : inkMuted, rect: CGRect(x: cols[3].1, y: cursorY - 22, width: cols[3].2, height: 14))
            drawText(ctx: ctx, text: ev.dnsStayedGreen ? "GREEN" : "FAIL", fontName: "Helvetica", size: 8, color: emerald, rect: CGRect(x: cols[4].1, y: cursorY - 22, width: cols[4].2, height: 14))
            drawText(ctx: ctx, text: ev.recoveryNote, fontName: "Helvetica", size: 7.5, color: inkMuted, rect: CGRect(x: cols[5].1, y: cursorY - 30, width: cols[5].2, height: 24))
            cursorY -= itemH
        }

        cursorY -= 20

        // Formal Escalation Ask Box
        let askH: CGFloat = 82
        let askY = max(64, cursorY - askH)
        ctx.setFillColor(panelBg)
        ctx.fill(CGRect(x: margin, y: askY, width: contentWidth, height: askH))
        ctx.setFillColor(cobalt)
        ctx.fill(CGRect(x: margin, y: askY, width: 4, height: askH))

        drawText(ctx: ctx, text: "Requested ISP Escalation Action", fontName: "Helvetica-Bold", size: 10.5, color: inkDark, rect: CGRect(x: margin + 14, y: askY + askH - 22, width: contentWidth - 24, height: 15))
        let askBody = "1. Replace modem \(dossier.isp.modemModel) (MAC \(dossier.isp.modemMAC)) with a different hardware revision.\n2. Supply upstream DOCSIS/fiber signal telemetry and modem crash logs for the UTC windows logged above.\n3. Apply SLA outage credit of EUR \(String(format: "%.2f", dossier.estimatedCreditEUR)) to account \(dossier.isp.accountRef)."
        drawText(ctx: ctx, text: askBody, fontName: "Helvetica", size: 9, color: inkDark, rect: CGRect(x: margin + 14, y: askY + 8, width: contentWidth - 24, height: 48))

        // Footer
        drawText(
            ctx: ctx,
            text: "Generated locally by LinkMedic · Zero third-party telemetry · Verified multi-endpoint TCP/TLS probes",
            fontName: "Helvetica",
            size: 8,
            color: inkMuted,
            rect: CGRect(x: margin, y: 26, width: contentWidth, height: 12)
        )
    }

    private static func drawText(ctx: CGContext, text: String, fontName: String, size: CGFloat, color: CGColor, rect: CGRect) {
        let font = CTFontCreateWithName(fontName as CFString, size, nil)
        let attrs: [CFString: Any] = [
            kCTFontAttributeName: font,
            kCTForegroundColorAttributeName: color
        ]
        guard let attrStr = CFAttributedStringCreate(kCFAllocatorDefault, text as CFString, attrs as CFDictionary) else {
            return
        }
        let framesetter = CTFramesetterCreateWithAttributedString(attrStr)
        let path = CGPath(rect: rect, transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRangeMake(0, 0), path, nil)
        ctx.saveGState()
        ctx.textMatrix = .identity
        CTFrameDraw(frame, ctx)
        ctx.restoreGState()
    }
}
