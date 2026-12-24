import LinkMedicKit
import PDFKit
import SwiftUI

struct DossierExportView: View {
    @Bindable var store: WatchdogStore
    @State private var exportedPDFURL: URL?
    @State private var pdfError: String?

    private var dossier: ISPDossierSummary {
        store.currentDossier
    }

    private var dossierTaskKey: String {
        let ids = store.outages.map(\.id).joined(separator: ",")
        return "\(ids)|\(store.profile.isp.provider)|\(store.profile.isp.modemModel)|\(store.profile.isp.modemMAC)|\(store.profile.isp.accountRef)|\(store.profile.isp.monthlyFeeEUR)|\(store.isSimulatedData)"
    }

    var body: some View {
        ScrollView {
            ViewThatFits(in: .horizontal) {
                // Wide Mac / iPad side-by-side layout (>= 900 pt)
                HStack(alignment: .top, spacing: 20) {
                    summaryCard
                        .frame(minWidth: 380, maxWidth: 440)
                    previewCard
                        .frame(minWidth: 480, maxWidth: .infinity)
                }
                .frame(maxWidth: 1120)
                .frame(maxWidth: .infinity)

                // Compact iPhone / narrow split stacked layout
                VStack(alignment: .leading, spacing: 16) {
                    summaryCard
                    previewCard
                }
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .padding(16)
        }
        .background(TelemetryTheme.ground)
        .navigationTitle("ISP Dossier")
        .task(id: dossierTaskKey) {
            generatePDF()
        }
    }

    private var summaryCard: some View {
        InstrumentPanel {
            VStack(alignment: .leading, spacing: 10) {
                if store.isSimulatedData {
                    Label("SIMULATED SAMPLE — Not live ISP evidence", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(TelemetryTheme.signalBackup)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(TelemetryTheme.signalBackup.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }

                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("ISP Escalation & Refund Dossier")
                            .font(.headline)
                        Text("\(dossier.isp.provider) · \(dossier.isp.modemModel) · \(dossier.isp.modemMAC)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(TelemetryTheme.textSecondary)
                    }
                    Spacer()
                    Text(String(format: "€%.2f", dossier.estimatedCreditEUR))
                        .font(.title3.weight(.bold).monospacedDigit())
                        .foregroundStyle(TelemetryTheme.signalOK)
                }

                Text(dossier.executiveSummary)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)

                Divider()

                HStack(spacing: 10) {
                    if let pdfURL = exportedPDFURL {
                        ShareLink(item: pdfURL) {
                            Label("Share PDF", systemImage: "square.and.arrow.up")
                                .lineLimit(1)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(TelemetryTheme.actionFill)
                    } else {
                        Button {
                            generatePDF()
                        } label: {
                            Label("Generate PDF", systemImage: "doc.richtext.fill")
                                .lineLimit(1)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(TelemetryTheme.actionFill)
                    }

                    Button {
                        generatePDF()
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .accessibilityLabel("Refresh PDF")
                    }
                    .buttonStyle(.bordered)
                    .help("Refresh PDF")
                }

                if let pdfError {
                    Text(pdfError)
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.signalFreeze)
                }
            }
        }
    }

    @ViewBuilder
    private var previewCard: some View {
        if let pdfURL = exportedPDFURL {
            InstrumentPanel {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Rendered A4 PDF Preview")
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(pdfURL.lastPathComponent)
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(TelemetryTheme.textSecondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    PlatformPDFPreview(url: pdfURL)
                        .frame(height: 520)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            }
        }
    }

    private func generatePDF() {
        do {
            exportedPDFURL = try DossierPDFGenerator.writeTemporaryPDF(dossier: dossier)
            pdfError = nil
        } catch {
            pdfError = error.localizedDescription
        }
    }
}

#if os(iOS)
import UIKit

private struct PlatformPDFPreview: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.document = PDFDocument(url: url)
        return view
    }

    func updateUIView(_ uiView: PDFView, context: Context) {
        if uiView.document?.documentURL != url {
            uiView.document = PDFDocument(url: url)
        }
    }
}
#elseif os(macOS)
import AppKit

private struct PlatformPDFPreview: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.document = PDFDocument(url: url)
        return view
    }

    func updateNSView(_ nsView: PDFView, context: Context) {
        if nsView.document?.documentURL != url {
            nsView.document = PDFDocument(url: url)
        }
    }
}
#endif
