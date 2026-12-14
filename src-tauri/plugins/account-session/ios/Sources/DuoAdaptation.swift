import Foundation
import Tauri
import UIKit
import WebKit

// iPhone Duo 第三层适配：铰链 / 保留区域桥 + 原生液态玻璃 rail。
//
// 编译守卫（关键）：UIHingeInteraction 与 UIView.reservedRegions 是
// iOS 27.1 SDK 才有的符号，Xcode 27.0 SDK 里根本没有声明，
// if #available 挡不住编译期符号解析。必须整段用
// #if canImport(UIKit, _version: 9127.0.85)（27.1 SDK 的 UIKit
// module version）排除，内层再叠 #available(iOS 27.1, *) 做运行时守卫。
// 对外门面只暴露 String / Double / Bool / CGRect 等旧类型，
// 27.1 类型绝不出现在 #if 之外（包括存储属性与函数签名）。
// 玻璃 API 是 iOS 26.0 首发，用 #if compiler(>=6.2)（Xcode 26+）
// + #available(iOS 26.0, *) 双守卫；旧 SDK / 旧系统自动回退，
// 前端继续用第二层 CSS rail。

struct DuoStatePayload: Encodable {
  var kind: String = "duoState"
  // 27.1 铰链/保留区域 API 是否可用（编译期 + 运行时双满足）
  var supported: Bool = false
  // unknown / closed / partiallyOpen / fullyOpen / unavailable
  var hingeStatus: String = "unavailable"
  var hingeAngleDegrees: Double = -1
  var windowWidth: Double = 0
  var windowHeight: Double = 0
  var safeTop: Double = 0
  var safeLeft: Double = 0
  var safeBottom: Double = 0
  var safeRight: Double = 0
  // right = 右侧竖排栏形态（外屏/内屏横向）或内屏展开；none = 普通形态
  var railSide: String = "none"
  var foldActive: Bool = false
  // vertical = 书本姿态竖折痕；horizontal = 桌面姿态横折痕；none
  var foldOrientation: String = "none"
  var foldX: Double = 0
  var foldY: Double = 0
  var foldWidth: Double = 0
  var foldHeight: Double = 0
  var occlusionActive: Bool = false
  var occlusionX: Double = 0
  var occlusionY: Double = 0
  var occlusionWidth: Double = 0
  var occlusionHeight: Double = 0
  // 原生玻璃 rail 当前是否真实显示；前端据此隐藏 CSS rail，防双 rail
  var nativeRailVisible: Bool = false
}

struct DuoTabEventPayload: Encodable {
  var kind: String = "duoTabSelected"
  var tab: String
}

/// 门面：插件与前端只跟它打交道，不直接碰 27.1 类型。
final class DuoBridge {
  static let shared = DuoBridge()

  private weak var hostWebView: WKWebView?
  private var channel: Channel?
  private var impl: AnyObject?
  private var lastEmittedSignature: String = ""

  // 原生 rail 状态（B 层写入，A 层恒为 false）
  var nativeRailVisible: Bool = false {
    didSet {
      if nativeRailVisible != oldValue {
        refresh(force: true)
      }
    }
  }
  /// 原生 rail 的 tab 点击回调（B 层设置）
  var onNativeTabSelected: ((String) -> Void)?

  private var hingeStatus: String = "unavailable"
  private var hingeAngleDegrees: Double = -1
  private var supported: Bool = false
  private var foldFrame: CGRect?
  private var occlusionFrame: CGRect?

  private init() {}

  func attach(webview: WKWebView) {
    hostWebView = webview
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      if impl == nil {
        let monitor = DuoMonitorImpl()
        monitor.onHinge = { [weak self] status, angleDegrees in
          guard let self = self else { return }
          self.hingeStatus = status
          self.hingeAngleDegrees = angleDegrees
          self.refresh()
        }
        monitor.onRegions = { [weak self] fold, occlusion in
          guard let self = self else { return }
          self.foldFrame = fold
          self.occlusionFrame = occlusion
          self.refresh()
        }
        impl = monitor
        supported = true
        monitor.attach(to: webview)
      } else if let monitor = impl as? DuoMonitorImpl {
        monitor.attach(to: webview)
      }
    }
    #endif
    refresh(force: true)
  }

  func setChannel(_ channel: Channel) {
    self.channel = channel
    lastEmittedSignature = ""
    refresh(force: true)
  }

  func currentPayload() -> DuoStatePayload {
    var payload = DuoStatePayload()
    payload.supported = supported
    payload.hingeStatus = hingeStatus
    payload.hingeAngleDegrees = hingeAngleDegrees
    payload.nativeRailVisible = nativeRailVisible
    if let wv = hostWebView {
      let bounds = wv.bounds
      payload.windowWidth = Double(bounds.width)
      payload.windowHeight = Double(bounds.height)
      let insets = wv.safeAreaInsets
      payload.safeTop = Double(insets.top)
      payload.safeLeft = Double(insets.left)
      payload.safeBottom = Double(insets.bottom)
      payload.safeRight = Double(insets.right)
      // 与第二层 CSS 一致：宽度 >=560（内屏展开）或右安全区 >0
      // （外屏/内屏横向竖排栏形态）时 rail 在右侧；普通 iPhone 为 none。
      payload.railSide = (bounds.width >= 560 || insets.right > 0) ? "right" : "none"
    }
    if let fold = foldFrame, fold.width > 0 || fold.height > 0 {
      payload.foldActive = true
      payload.foldOrientation = fold.height > fold.width ? "vertical" : "horizontal"
      payload.foldX = Double(fold.origin.x)
      payload.foldY = Double(fold.origin.y)
      payload.foldWidth = Double(fold.width)
      payload.foldHeight = Double(fold.height)
    }
    if let occ = occlusionFrame, occ.width > 0, occ.height > 0 {
      payload.occlusionActive = true
      payload.occlusionX = Double(occ.origin.x)
      payload.occlusionY = Double(occ.origin.y)
      payload.occlusionWidth = Double(occ.width)
      payload.occlusionHeight = Double(occ.height)
    }
    return payload
  }

  /// 折叠/旋转/relayout 后调用；状态没实质变化时不重复上报
  /// （角度连续变化不触发上报，前端只判 status）。
  func refresh(force: Bool = false) {
    let payload = currentPayload()
    let signature = [
      payload.supported ? "1" : "0",
      payload.hingeStatus,
      "\(Int(payload.windowWidth))x\(Int(payload.windowHeight))",
      "\(Int(payload.safeTop)),\(Int(payload.safeLeft)),\(Int(payload.safeBottom)),\(Int(payload.safeRight))",
      payload.railSide,
      payload.foldActive
        ? "\(payload.foldOrientation):\(Int(payload.foldX)),\(Int(payload.foldY)),\(Int(payload.foldWidth)),\(Int(payload.foldHeight))"
        : "nofold",
      payload.occlusionActive
        ? "\(Int(payload.occlusionX)),\(Int(payload.occlusionY)),\(Int(payload.occlusionWidth)),\(Int(payload.occlusionHeight))"
        : "noocc",
      payload.nativeRailVisible ? "rail1" : "rail0",
    ].joined(separator: "|")
    if !force && signature == lastEmittedSignature {
      return
    }
    lastEmittedSignature = signature
    if let channel = channel {
      try? channel.send(payload)
    }
  }

  func emitNativeTabSelected(_ tab: String) {
    if let channel = channel {
      try? channel.send(DuoTabEventPayload(tab: tab))
    }
    onNativeTabSelected?(tab)
  }
}

#if canImport(UIKit, _version: 9127.0.85)
/// 探针 view：铺满宿主 superview，在 updateConstraints 里读保留区域。
/// Apple 的正式机制是 UIKit 追踪 updateConstraints 中读过的 region，
/// region 变化时自动重跑；layoutSubviews 里再兜底重查一次。
@available(iOS 27.1, *)
final class DuoProbeView: UIView {
  var onRegions: ((_ fold: CGRect?, _ occlusion: CGRect?) -> Void)?

  override func updateConstraints() {
    readRegions()
    super.updateConstraints()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    readRegions()
  }

  private func readRegions() {
    // 默认只返回 active 且与本 view 相交的 region；
    // division active = 半开折痕，occlusion active = 相机/灵动岛等遮挡。
    let divisions = reservedRegions(kind: .division)
    let fold = divisions.first(where: { $0.isActive })?.frame
    let occlusions = reservedRegions(kind: .occlusion)
    // 取面积最大的遮挡区（相机/状态簇），供 rail 与顶栏避让
    let occlusion = occlusions
      .filter { $0.isActive }
      .max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height })?
      .frame
    onRegions?(fold, occlusion)
  }
}

@available(iOS 27.1, *)
final class DuoMonitorImpl {
  var onHinge: ((_ status: String, _ angleDegrees: Double) -> Void)?
  var onRegions: ((_ fold: CGRect?, _ occlusion: CGRect?) -> Void)?

  private var interaction: UIHingeInteraction?
  private var probe: DuoProbeView?
  private weak var attachedSuperview: UIView?

  func attach(to webview: WKWebView) {
    guard let superview = webview.superview else {
      // superview 还没就位时稍后重试，插件 relayout 也会再调 refresh
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self, weak webview] in
        guard let self = self, let webview = webview else { return }
        self.attach(to: webview)
      }
      return
    }
    if attachedSuperview === superview, probe != nil {
      probe?.setNeedsUpdateConstraints()
      probe?.setNeedsLayout()
      return
    }
    attachedSuperview = superview

    let probeView = DuoProbeView()
    probeView.isUserInteractionEnabled = false
    probeView.backgroundColor = .clear
    probeView.translatesAutoresizingMaskIntoConstraints = false
    superview.addSubview(probeView)
    NSLayoutConstraint.activate([
      probeView.topAnchor.constraint(equalTo: superview.topAnchor),
      probeView.bottomAnchor.constraint(equalTo: superview.bottomAnchor),
      probeView.leadingAnchor.constraint(equalTo: superview.leadingAnchor),
      probeView.trailingAnchor.constraint(equalTo: superview.trailingAnchor),
    ])
    probeView.onRegions = { [weak self] fold, occlusion in
      self?.onRegions?(fold, occlusion)
    }
    probe = probeView

    // 铰链交互挂在常驻 hierarchy 的 superview 上；
    // handler 里不直接读 reservedRegions（有读到旧值的实测报告），
    // 只触发失效重排，让下一轮 updateConstraints/layout 再读。
    let hingeInteraction = UIHingeInteraction { [weak self] _, update in
      guard let self = self else { return }
      guard let hinge = update.hinge else {
        self.onHinge?("unavailable", -1)
        return
      }
      let status: String
      switch hinge.status {
      case .closed:
        status = "closed"
      case .partiallyOpen:
        status = "partiallyOpen"
      case .fullyOpen:
        status = "fullyOpen"
      default:
        status = "unknown"
      }
      self.onHinge?(status, Double(hinge.angle) * 180.0 / Double.pi)
      self.probe?.setNeedsUpdateConstraints()
      self.probe?.setNeedsLayout()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
        self?.probe?.setNeedsUpdateConstraints()
        self?.probe?.setNeedsLayout()
      }
    }
    interaction = hingeInteraction
    superview.addInteraction(hingeInteraction)
    probeView.setNeedsUpdateConstraints()
  }
}
#endif
