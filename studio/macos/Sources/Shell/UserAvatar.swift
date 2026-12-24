import SwiftUI

struct UserAvatar: View {
    let user: VirtualUser?
    let override: String?
    let size: CGFloat

    private var tint: Color {
        guard let user else { return .secondary }
        let colors: [Color] = [.indigo, .teal, .orange, .purple, .blue, .pink, .mint]
        return colors[user.id.utf8.reduce(0) { ($0 * 31 + Int($1)) % colors.count }]
    }

    var body: some View {
        ZStack {
            Circle().fill(tint.opacity(0.15).gradient)
            if let user {
                if let glyph = override ?? user.avatar {
                    Text(String(glyph.prefix(1))).font(.system(size: size * 0.65))
                } else {
                    Text(String(user.name.prefix(1)).uppercased())
                        .font(.system(size: size * 0.45, weight: .semibold, design: .rounded)).foregroundStyle(tint)
                }
            } else {
                Image(systemName: "person.crop.circle.badge.questionmark").font(.system(size: size * 0.55)).foregroundStyle(.secondary)
            }
        }.frame(width: size, height: size).accessibilityHidden(true)
    }
}

struct EditableUserAvatar: View {
    let user: VirtualUser
    @Binding var avatar: String?
    @State private var editing = false
    private let choices = ["👩🏻‍🚀", "👨🏽‍💻", "👩🏾‍🎨", "🧑🏼‍🔬", "👨🏻‍🍳", "👩🏽‍🎓",
                           "👩🏼‍💻", "👨🏿‍🚀", "🧑🏻‍🎤", "👩🏽‍⚕️", "🧑🏾‍🌾", "🧙🏻‍♂️",
                           "🦊", "🐼", "🐯", "🐨", "🐰", "🐱", "🐸", "🐙", "🦁", "🦉", "🤖", "👽"]

    var body: some View {
        Button {
            editing = true
        } label: {
            UserAvatar(user: user, override: avatar, size: 64)
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: "pencil").font(.caption.bold()).padding(5).background(.regularMaterial, in: Circle())
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Change avatar for \(user.name)")
        .accessibilityValue(avatar ?? user.avatar ?? "Initial")
        .help("Change avatar for \(user.name)")
        .popover(isPresented: $editing) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Avatar for \(user.name)").font(.headline)
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(38)), count: 6), spacing: 6) {
                    ForEach(choices, id: \.self) { glyph in
                        let selected = (avatar ?? user.avatar) == glyph
                        Button {
                            avatar = glyph
                            editing = false
                        } label: {
                            Text(glyph).font(.title).frame(width: 38, height: 38)
                                .background(.selection.opacity(selected ? 0.25 : 0), in: Circle())
                                .overlay(alignment: .bottomTrailing) {
                                    if selected { Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.multicolor) }
                                }
                        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                Divider()
                HStack {
                    UserAvatar(user: user, override: nil, size: 26)
                    Button("Use Project Default") { avatar = nil; editing = false }.disabled(avatar == nil)
                }
                Text("Changes apply to this workspace on this Mac.").font(.caption).foregroundStyle(.secondary)
            }.padding(16).frame(width: 304)
        }
    }
}
