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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                InstrumentPanel {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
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

                        HStack(spacing: 12) {
                            Button {
                                generatePDF()
                            } label: {
                                Label("Refresh PDF", systemImage: "doc.richtext.fill")
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(TelemetryTheme.actionFill)

                            if let pdfURL = exportedPDFURL {
                                ShareLink(item: pdfURL) {
                                    Label("Share PDF", systemImage: "square.and.arrow.up")
                                        .lineLimit(1)
                                }
                                .buttonStyle(.bordered)
                            }
                        }

                        if let pdfError {
                            Text(pdfError)
                                .font(.caption)
                                .foregroundStyle(TelemetryTheme.signalFreeze)
                        }
                    }
                }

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
                            }
                            PlatformPDFPreview(url: pdfURL)
                                .frame(height: 460)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }
            }
            .padding(16)
        }
        .background(TelemetryTheme.ground)
        .navigationTitle("ISP Dossier")
        .onAppear {
            if exportedPDFURL == nil {
                generatePDF()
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
