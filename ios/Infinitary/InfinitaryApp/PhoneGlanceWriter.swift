import InfinitaryKit
import SwiftUI
import UIKit
import WidgetKit

/// INF-7417, piece 1 of INF-7404's approved plan (docs/ios.md, "The Home Screen widget"): the app's slot of the widget's
/// record. While a computer shows and its board is read, each change of what Home shows writes the slot and asks iOS
/// to draw the widget again; leaving or forgetting the computer shown, or showing none, writes a record that names no
/// computer, so the widget keeps no card of a computer the phone let go of.
@MainActor final class PhoneGlanceWriter {
    /// The facts last written, so a board change that moves nothing the widget shows writes nothing.
    private var written: PhoneGlance?
    /// When the slot was last written; facts unchanged for this long are written again with a newer time.
    private var writtenAt = Date.distantPast
    static let restamp: TimeInterval = 5 * 60
    /// The colors last drawn, kept for a record that names no computer.
    private(set) var colors: PhoneGlance.Colors?
    private let save: (PhoneGlance) throws -> Void
    private let redraw: () -> Void

    init(save: @escaping (PhoneGlance) throws -> Void = { try PhoneGlanceStore.save($0, in: .app) },
         redraw: @escaping () -> Void = { WidgetCenter.shared.reloadAllTimelines() }) {
        self.save = save
        self.redraw = redraw
    }

    /// Writes what Home shows for `session` once its board is read; before then the last record stays, with its time.
    func shown(_ session: ReadOnlySession, colors: PhoneGlance.Colors?, now: Date = Date(), force: Bool = false) {
        if let colors { self.colors = colors }
        guard let board = session.board else { return }
        let computer = PhoneGlance.Computer(pin: session.mac.pin, name: session.mac.name)
        keep(.of(computer: computer, board: board, stack: session.openStack, at: now, colors: self.colors), now: now, force: force)
    }

    /// No computer shows: the widget says to open Infinitary.
    func none(now: Date = Date()) {
        keep(.none(at: now.timeIntervalSince1970, colors: colors), now: now, force: false)
    }

    private func keep(_ glance: PhoneGlance, now: Date, force: Bool) {
        var facts = glance; facts.at = 0
        guard force || facts != written || now.timeIntervalSince(writtenAt) >= Self.restamp else { return }
        // A write the Keychain refuses, such as before the first unlock, is tried again at the next change.
        do { try save(glance) } catch { return }
        written = facts; writtenAt = now
        redraw()
    }

    /// The app's colors in each base, as the window draws them under the phone's own Theme: a look that sets its base
    /// draws in that base whatever the device's appearance, so both of the record's palettes hold it.
    static func colors(_ look: PhoneLook) -> PhoneGlance.Colors {
        func palette(_ base: UIUserInterfaceStyle) -> PhoneGlance.Palette {
            let traits = UITraitCollection { traits in
                traits.userInterfaceStyle = look.style == .unspecified ? base : look.style
                traits[PhoneColorThemeTrait.self] = look.traitValue
            }
            let p = PhoneTheme.palette(traits)
            return PhoneGlance.Palette(background: hex(p.background), surface: hex(p.surface), line: hex(p.line), text: hex(p.text),
                                       secondary: hex(p.secondary), muted: hex(p.muted), accent: hex(p.accent), hot: hex(p.hot),
                                       wire: hex(p.wire), wireDim: hex(p.wireDim))
        }
        return PhoneGlance.Colors(dark: palette(.dark), light: palette(.light))
    }

    static func hex(_ color: UIColor) -> String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ x: CGFloat) -> String { String(format: "%02x", Int((min(max(x, 0), 1) * 255).rounded())) }
        return "#" + byte(r) + byte(g) + byte(b) + byte(a)
    }
}

/// Watches what the widget shows of the computer shown, apart from Home's own views, so a board change redraws only
/// this empty view. Leaving the app stamps the record with the time the facts were last seen true.
struct PhoneGlanceWatch: View {
    let session: ReadOnlySession
    let writer: PhoneGlanceWriter
    @Environment(PhoneAppearance.self) private var appearance: PhoneAppearance?
    @Environment(\.scenePhase) private var phase

    var body: some View {
        let colors = appearance.map { PhoneGlanceWriter.colors($0.look) }
        let facts = session.board.map { board in
            PhoneGlance.of(computer: .init(pin: session.mac.pin, name: session.mac.name), board: board,
                           stack: session.openStack, at: .distantPast, colors: colors)
        }
        Color.clear.frame(width: 0, height: 0).accessibilityHidden(true)
            .onChange(of: facts, initial: true) { writer.shown(session, colors: colors) }
            .onChange(of: phase) { _, phase in if phase == .background { writer.shown(session, colors: colors, force: true) } }
    }
}

/// INF-7417: a widget tap that opens a place in the app rather than a card: a working task's record in Tasks, Home ready
/// to type, or Home. The workspace of the computer it names takes it once and lets the model drop it.
struct PhoneGlanceOpening: Equatable {
    enum Place: Equatable { case task(String), message, home }
    let place: Place
    let id = UUID()
    var taken: @MainActor () -> Void = {}
    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
}

extension EnvironmentValues {
    @Entry var phoneGlanceOpening: PhoneGlanceOpening? = nil
}
