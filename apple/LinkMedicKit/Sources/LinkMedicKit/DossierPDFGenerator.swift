import CoreGraphics
import CoreText
import Foundation

/// Pure CoreGraphics + CoreText multi-page A4 PDF generator for ISP Escalation & Refund Dossiers.
/// Produces an identical, paginated vector PDF on both iOS and macOS with zero UI framework coupling.
public enum DossierPDFGenerator {
    private static let pageWidth: CGFloat = 595.28 // A4 points
    private static let pageHeight: CGFloat = 841.89
    private static let margin: CGFloat = 44
    private static let bottomSafeY: CGFloat = 56

    private struct TableCol {
        let title: String
        let x: CGFloat
        let width: CGFloat
    }

    private struct PreparedRow {
        let event: OutageRecord
        let height: CGFloat
        let noteText: String
    }

    private struct PagePlan {
        let isFirst: Bool
        let rows: [PreparedRow]
        let includeAskBox: Bool
    }

    public static func generatePDF(dossier: ISPDossierSummary) throws -> Data {
        var mediaBox = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
        let data = NSMutableData()
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &mediaBox, nil)
        else {
            throw NSError(domain: "LinkMedicPDF", code: 1, userInfo: [NSLocalizedDescriptionKey: "Could not initialize PDF context"])
        }

        let contentWidth = pageWidth - margin * 2
        let cols = tableColumns(contentWidth: contentWidth)
        let noteWidth = cols[5].width

        let preparedRows: [PreparedRow] = dossier.incidents.map { ev in
            let note = (ev.plugDryRun ?? false) && !ev.recoveryNote.contains("DRY-RUN")
                ? "[DRY-RUN] \(ev.recoveryNote)"
                : ev.recoveryNote
            let measured = measureTextHeight(text: note, fontName: "Helvetica", size: 7.5, width: noteWidth)
            let h = max(28, ceil(measured) + 12)
            return PreparedRow(event: ev, height: h, noteText: note)
        }

        let pages = buildPagePlans(dossier: dossier, rows: preparedRows)
        let totalPages = pages.count

        for (index, plan) in pages.enumerated() {
            ctx.beginPDFPage(nil)
            drawPage(
                ctx: ctx,
                dossier: dossier,
                plan: plan,
                cols: cols,
                pageNumber: index + 1,
                totalPages: totalPages
            )
            ctx.endPDFPage()
        }
        ctx.closePDF()

        return data as Data
    }

    public static func writeTemporaryPDF(dossier: ISPDossierSummary) throws -> URL {
        let pdfData = try generatePDF(dossier: dossier)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd-HHmmss"
        f.timeZone = TimeZone(secondsFromGMT: 0)

        let safeProvider = sanitizeFilenameToken(dossier.isp.provider)
        let filename = "LinkMedic-ISP-Dossier-\(safeProvider)-\(f.string(from: dossier.generatedAt)).pdf"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        try pdfData.write(to: url, options: .atomic)
        return url
    }

    public static func sanitizeFilenameToken(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .unicodeScalars
            .map { allowed.contains($0) ? Character($0) : "-" }
        let collapsed = String(cleaned)
            .replacingOccurrences(of: "--+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-_"))
        return collapsed.isEmpty ? "ISP" : String(collapsed.prefix(40))
    }

    private static func tableColumns(contentWidth: CGFloat) -> [TableCol] {
        [
            TableCol(title: "Incident ID", x: margin + 6, width: 114),
            TableCol(title: "Start (UTC)", x: margin + 122, width: 88),
            TableCol(title: "Duration", x: margin + 212, width: 48),
            TableCol(title: "Carrier", x: margin + 262, width: 46),
            TableCol(title: "DNS", x: margin + 310, width: 44),
            TableCol(title: "Recovery Proof", x: margin + 356, width: contentWidth - 362)
        ]
    }

    private static func firstPageTableStartY(isSimulated: Bool) -> CGFloat {
        // Header(92) + optional sim banner(26) + gap(20) + meta(70) + gap(18) + kpi(54) + gap(20) + summary(88) + tableTitle(24) + tableHeader(22)
        let bannerH: CGFloat = isSimulated ? 26 : 0
        return pageHeight - 92 - bannerH - 20 - 70 - 18 - 54 - 20 - 88 - 24 - 22
    }

    private static func continuationTableStartY(isSimulated: Bool) -> CGFloat {
        let bannerH: CGFloat = isSimulated ? 22 : 0
        return pageHeight - 54 - bannerH - 20 - 22
    }

    private static func buildPagePlans(dossier: ISPDossierSummary, rows: [PreparedRow]) -> [PagePlan] {
        let askRequiredH: CGFloat = dossier.totalIncidents > 0 ? 104 : 0
        var plans: [PagePlan] = []
        var currentRows: [PreparedRow] = []
        var isFirst = true
        var cursorY = firstPageTableStartY(isSimulated: dossier.isSimulated)

        for row in rows {
            if cursorY - row.height < bottomSafeY && !currentRows.isEmpty {
                plans.append(PagePlan(isFirst: isFirst, rows: currentRows, includeAskBox: false))
                currentRows = []
                isFirst = false
                cursorY = continuationTableStartY(isSimulated: dossier.isSimulated)
            }
            currentRows.append(row)
            cursorY -= row.height
        }

        if askRequiredH > 0 {
            if cursorY - askRequiredH < bottomSafeY {
                plans.append(PagePlan(isFirst: isFirst, rows: currentRows, includeAskBox: false))
                plans.append(PagePlan(isFirst: false, rows: [], includeAskBox: true))
            } else {
                plans.append(PagePlan(isFirst: isFirst, rows: currentRows, includeAskBox: true))
            }
        } else {
            plans.append(PagePlan(isFirst: isFirst, rows: currentRows, includeAskBox: false))
        }

        return plans
    }

    private static func drawPage(
        ctx: CGContext,
        dossier: ISPDossierSummary,
        plan: PagePlan,
        cols: [TableCol],
        pageNumber: Int,
        totalPages: Int
    ) {
        let contentWidth = pageWidth - margin * 2
        let inkDark = CGColor(red: 0.051, green: 0.082, blue: 0.125, alpha: 1)
        let inkMuted = CGColor(red: 0.278, green: 0.333, blue: 0.412, alpha: 1)
        let cobalt = CGColor(red: 0.114, green: 0.306, blue: 0.847, alpha: 1)
        // #047857 dark emerald for >5:1 AA contrast on white at small print sizes
        let emerald = CGColor(red: 0.016, green: 0.471, blue: 0.341, alpha: 1)
        let crimson = CGColor(red: 0.784, green: 0.118, blue: 0.118, alpha: 1)
        let amberBg = CGColor(red: 0.996, green: 0.953, blue: 0.780, alpha: 1)
        let amberInk = CGColor(red: 0.573, green: 0.251, blue: 0.055, alpha: 1)
        let panelBg = CGColor(red: 0.945, green: 0.957, blue: 0.973, alpha: 1)
        let hairline = CGColor(red: 0.847, green: 0.875, blue: 0.910, alpha: 1)
        let white = CGColor(red: 1, green: 1, blue: 1, alpha: 1)

        var cursorY: CGFloat

        if plan.isFirst {
            let headerHeight: CGFloat = 92
            ctx.setFillColor(inkDark)
            ctx.fill(CGRect(x: 0, y: pageHeight - headerHeight, width: pageWidth, height: headerHeight))
            ctx.setFillColor(cobalt)
            ctx.fill(CGRect(x: 0, y: pageHeight - 5, width: pageWidth, height: 5))

            drawText(ctx: ctx, text: "LinkMedic", fontName: "Helvetica-Bold", size: 22, color: white, rect: CGRect(x: margin, y: pageHeight - 44, width: 220, height: 28))
            drawText(
                ctx: ctx,
                text: dossier.isSimulated ? "ISP Escalation Dossier (Simulated Sample)" : "ISP Escalation & Refund Evidence Dossier",
                fontName: "Helvetica",
                size: 11,
                color: CGColor(red: 0.78, green: 0.84, blue: 0.91, alpha: 1),
                rect: CGRect(x: margin, y: pageHeight - 66, width: 320, height: 18)
            )

            let iso = Date.ISO8601FormatStyle(includingFractionalSeconds: false).format(dossier.generatedAt)
            drawText(ctx: ctx, text: "Generated: \(iso)", fontName: "Helvetica", size: 9.5, color: CGColor(red: 0.78, green: 0.84, blue: 0.91, alpha: 1), rect: CGRect(x: pageWidth - margin - 210, y: pageHeight - 40, width: 210, height: 16))
            drawText(ctx: ctx, text: "Account: \(dossier.isp.accountRef)", fontName: "Helvetica-Bold", size: 10, color: white, rect: CGRect(x: pageWidth - margin - 210, y: pageHeight - 58, width: 210, height: 16))

            cursorY = pageHeight - headerHeight

            if dossier.isSimulated {
                let bannerH: CGFloat = 26
                ctx.setFillColor(amberBg)
                ctx.fill(CGRect(x: 0, y: cursorY - bannerH, width: pageWidth, height: bannerH))
                drawText(
                    ctx: ctx,
                    text: "SIMULATED SAMPLE DATA — Generated from LinkMedic Offline Hardware Simulator (not live ISP evidence)",
                    fontName: "Helvetica-Bold",
                    size: 8.5,
                    color: amberInk,
                    rect: CGRect(x: margin, y: cursorY - 19, width: contentWidth, height: 14)
                )
                cursorY -= bannerH
            }
            cursorY -= 20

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
                (dossier.isSimulated ? "Sample Incidents" : "Verified Incidents", "\(dossier.totalIncidents)", inkDark),
                ("Silent Freezes (UP+DNS)", "\(dossier.silentFreezeCount)", crimson),
                ("Total Downtime", String(format: "%.1f min", dossier.totalDowntimeMinutes), inkDark),
                ("Illustrative SLA Credit", String(format: "EUR %.2f", dossier.estimatedCreditEUR), emerald)
            ]
            for (i, item) in kpis.enumerated() {
                let x = margin + CGFloat(i) * (kpiW + 8)
                ctx.setStrokeColor(hairline)
                ctx.stroke(CGRect(x: x, y: cursorY - kpiH, width: kpiW, height: kpiH))
                drawText(ctx: ctx, text: item.0, fontName: "Helvetica", size: 8.2, color: inkMuted, rect: CGRect(x: x + 10, y: cursorY - 20, width: kpiW - 14, height: 13))
                drawText(ctx: ctx, text: item.1, fontName: "Helvetica-Bold", size: 15, color: item.2, rect: CGRect(x: x + 10, y: cursorY - 44, width: kpiW - 14, height: 20))
            }
            cursorY -= (kpiH + 20)

            // Executive Forensic Summary
            drawText(ctx: ctx, text: "Executive Summary", fontName: "Helvetica-Bold", size: 12, color: inkDark, rect: CGRect(x: margin, y: cursorY - 16, width: contentWidth, height: 16))
            cursorY -= 22
            drawText(ctx: ctx, text: dossier.executiveSummary, fontName: "Helvetica", size: 9.6, color: inkDark, rect: CGRect(x: margin, y: cursorY - 58, width: contentWidth, height: 56))
            cursorY -= 66

            // Timestamped Incident Table Title
            drawText(ctx: ctx, text: "Timestamped Incident Ledger (UTC)", fontName: "Helvetica-Bold", size: 12, color: inkDark, rect: CGRect(x: margin, y: cursorY - 16, width: contentWidth, height: 16))
            cursorY -= 24
        } else {
            // Compact continuation header
            let hdrH: CGFloat = 54
            ctx.setFillColor(inkDark)
            ctx.fill(CGRect(x: 0, y: pageHeight - hdrH, width: pageWidth, height: hdrH))
            ctx.setFillColor(cobalt)
            ctx.fill(CGRect(x: 0, y: pageHeight - 4, width: pageWidth, height: 4))
            drawText(ctx: ctx, text: "LinkMedic — ISP Incident Ledger (continued)", fontName: "Helvetica-Bold", size: 12, color: white, rect: CGRect(x: margin, y: pageHeight - 36, width: 340, height: 18))
            drawText(ctx: ctx, text: "\(dossier.isp.provider) · \(dossier.isp.accountRef)", fontName: "Helvetica", size: 9.5, color: CGColor(red: 0.78, green: 0.84, blue: 0.91, alpha: 1), rect: CGRect(x: pageWidth - margin - 200, y: pageHeight - 35, width: 200, height: 16))
            cursorY = pageHeight - hdrH

            if dossier.isSimulated {
                let bannerH: CGFloat = 22
                ctx.setFillColor(amberBg)
                ctx.fill(CGRect(x: 0, y: cursorY - bannerH, width: pageWidth, height: bannerH))
                drawText(ctx: ctx, text: "SIMULATED SAMPLE DATA — Offline Hardware Simulator", fontName: "Helvetica-Bold", size: 8, color: amberInk, rect: CGRect(x: margin, y: cursorY - 16, width: contentWidth, height: 12))
                cursorY -= bannerH
            }
            cursorY -= 20
        }

        // Draw Table Header whenever page has rows (or on page 1 when empty)
        if !plan.rows.isEmpty || plan.isFirst {
            let rowH: CGFloat = 22
            ctx.setFillColor(inkDark)
            ctx.fill(CGRect(x: margin, y: cursorY - rowH, width: contentWidth, height: rowH))
            for col in cols {
                drawText(ctx: ctx, text: col.title, fontName: "Helvetica-Bold", size: 8.5, color: white, rect: CGRect(x: col.x, y: cursorY - 16, width: col.width, height: 12))
            }
            cursorY -= rowH
        }

        if plan.rows.isEmpty && plan.isFirst {
            drawText(
                ctx: ctx,
                text: "No outages logged yet. LinkMedic records every detected freeze automatically.",
                fontName: "Helvetica",
                size: 9.5,
                color: inkMuted,
                rect: CGRect(x: margin + 8, y: cursorY - 28, width: contentWidth - 16, height: 18)
            )
            cursorY -= 36
        } else {
            let dateFmt = DateFormatter()
            dateFmt.locale = Locale(identifier: "en_US_POSIX")
            dateFmt.calendar = Calendar(identifier: .gregorian)
            dateFmt.dateFormat = "yyyy-MM-dd HH:mm"
            dateFmt.timeZone = TimeZone(secondsFromGMT: 0)

            for (idx, row) in plan.rows.enumerated() {
                let ev = row.event
                let itemH = row.height
                if idx % 2 == 1 {
                    ctx.setFillColor(panelBg)
                    ctx.fill(CGRect(x: margin, y: cursorY - itemH, width: contentWidth, height: itemH))
                }
                ctx.setStrokeColor(hairline)
                ctx.setLineWidth(0.5)
                ctx.move(to: CGPoint(x: margin, y: cursorY - itemH))
                ctx.addLine(to: CGPoint(x: margin + contentWidth, y: cursorY - itemH))
                ctx.strokePath()

                let textTop = cursorY - 18
                drawText(ctx: ctx, text: ev.id, fontName: "Helvetica-Bold", size: 7.8, color: inkDark, rect: CGRect(x: cols[0].x, y: textTop, width: cols[0].width, height: 14))
                drawText(ctx: ctx, text: dateFmt.string(from: ev.startedAt), fontName: "Helvetica", size: 7.8, color: inkDark, rect: CGRect(x: cols[1].x, y: textTop, width: cols[1].width, height: 14))
                drawText(ctx: ctx, text: ev.durationFormatted, fontName: "Helvetica-Bold", size: 7.8, color: crimson, rect: CGRect(x: cols[2].x, y: textTop, width: cols[2].width, height: 14))
                drawText(ctx: ctx, text: ev.carrierStayedUp ? "UP" : "DOWN", fontName: "Helvetica-Bold", size: 7.8, color: ev.carrierStayedUp ? crimson : inkMuted, rect: CGRect(x: cols[3].x, y: textTop, width: cols[3].width, height: 14))
                drawText(ctx: ctx, text: ev.dnsStayedGreen ? "GREEN" : "FAIL", fontName: "Helvetica-Bold", size: 7.8, color: ev.dnsStayedGreen ? emerald : inkMuted, rect: CGRect(x: cols[4].x, y: textTop, width: cols[4].width, height: 14))
                drawText(ctx: ctx, text: row.noteText, fontName: "Helvetica", size: 7.5, color: inkMuted, rect: CGRect(x: cols[5].x, y: cursorY - itemH + 4, width: cols[5].width, height: itemH - 8))
                cursorY -= itemH
            }
        }

        if plan.includeAskBox {
            cursorY -= 16
            let askH: CGFloat = 84
            let askY = max(bottomSafeY, cursorY - askH)
            ctx.setFillColor(panelBg)
            ctx.fill(CGRect(x: margin, y: askY, width: contentWidth, height: askH))
            ctx.setFillColor(cobalt)
            ctx.fill(CGRect(x: margin, y: askY, width: 4, height: askH))

            drawText(ctx: ctx, text: "Requested ISP Escalation Action", fontName: "Helvetica-Bold", size: 10.5, color: inkDark, rect: CGRect(x: margin + 14, y: askY + askH - 22, width: contentWidth - 24, height: 15))
            let creditLine = dossier.estimatedCreditEUR > 0
                ? "\n3. Apply illustrative SLA outage credit of EUR \(String(format: "%.2f", dossier.estimatedCreditEUR)) (\(dossier.impactedDayCount) impacted day(s)) to account \(dossier.isp.accountRef)."
                : ""
            let askBody = "1. Replace modem \(dossier.isp.modemModel) (MAC \(dossier.isp.modemMAC)) with a different hardware revision.\n2. Supply upstream DOCSIS/fiber signal telemetry and modem crash logs for the UTC windows logged above.\(creditLine)"
            drawText(ctx: ctx, text: askBody, fontName: "Helvetica", size: 8.8, color: inkDark, rect: CGRect(x: margin + 14, y: askY + 6, width: contentWidth - 24, height: 52))
        }

        // Footer + Page X of Y
        drawText(
            ctx: ctx,
            text: "Generated locally by LinkMedic · Zero third-party telemetry · Multi-endpoint TCP/TLS probes",
            fontName: "Helvetica",
            size: 8,
            color: inkMuted,
            rect: CGRect(x: margin, y: 24, width: contentWidth - 90, height: 12)
        )
        drawText(
            ctx: ctx,
            text: "Page \(pageNumber) of \(totalPages)",
            fontName: "Helvetica-Bold",
            size: 8,
            color: inkMuted,
            rect: CGRect(x: pageWidth - margin - 80, y: 24, width: 80, height: 12)
        )
    }

    private static func measureTextHeight(text: String, fontName: String, size: CGFloat, width: CGFloat) -> CGFloat {
        let font = CTFontCreateWithName(fontName as CFString, size, nil)
        let attrs: [CFString: Any] = [kCTFontAttributeName: font]
        guard let attrStr = CFAttributedStringCreate(kCFAllocatorDefault, text as CFString, attrs as CFDictionary) else {
            return size * 2
        }
        let framesetter = CTFramesetterCreateWithAttributedString(attrStr)
        let sizeEst = CTFramesetterSuggestFrameSizeWithConstraints(
            framesetter,
            CFRangeMake(0, 0),
            nil,
            CGSize(width: width, height: 600),
            nil
        )
        return sizeEst.height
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
