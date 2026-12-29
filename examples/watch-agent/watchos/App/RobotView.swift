import SceneKit
import SwiftUI

/// The agent's body: a small robot built from shapes, so the app ships no model file.
/// Apple has deprecated SceneKit, but it is still the 3D framework a watch app can use.
struct RobotView: View {
    let mood: AgentModel.Mood
    let turn: Double
    @State private var robot = Robot()

    var body: some View {
        SceneView(scene: robot.scene, options: [.rendersContinuously], preferredFramesPerSecond: 30)
            .onChange(of: mood, initial: true) { _, mood in robot.act(mood) }
            .onChange(of: turn) { _, turn in robot.body.eulerAngles.y = Float(turn) }
            .accessibilityLabel("Your agent")
    }
}

@MainActor
final class Robot {
    let scene = SCNScene()
    let body = SCNNode()
    private let head = SCNNode()
    private let mouth = SCNNode(geometry: SCNCapsule(capRadius: 0.04, height: 0.34))
    private let arm = SCNNode()

    init() {
        let shell = Self.material(.init(red: 0.96, green: 0.70, blue: 0.30, alpha: 1))
        let dark = Self.material(.init(white: 0.08, alpha: 1))
        let glow = SCNMaterial()
        glow.diffuse.contents = UIColor(red: 0.36, green: 0.89, blue: 0.61, alpha: 1)
        glow.emission.contents = glow.diffuse.contents

        head.addChildNode(Self.part(SCNBox(width: 1.5, height: 1.15, length: 1.1, chamferRadius: 0.32), shell))
        head.addChildNode(Self.part(SCNBox(width: 1.2, height: 0.8, length: 0.1, chamferRadius: 0.22), dark, at: .init(0, 0, 0.54)))
        for x: Float in [-0.28, 0.28] {
            head.addChildNode(Self.part(SCNSphere(radius: 0.1), glow, at: .init(x, 0.1, 0.6)))
        }
        mouth.geometry?.materials = [glow]
        mouth.position = .init(0, -0.2, 0.6)
        mouth.eulerAngles.z = .pi / 2
        head.addChildNode(mouth)
        head.addChildNode(Self.part(SCNCylinder(radius: 0.03, height: 0.35), shell, at: .init(0, 0.72, 0)))
        head.addChildNode(Self.part(SCNSphere(radius: 0.09), glow, at: .init(0, 0.93, 0)))
        head.position = .init(0, 0.55, 0)

        body.addChildNode(head)
        body.addChildNode(Self.part(SCNCapsule(capRadius: 0.48, height: 1.3), shell, at: .init(0, -0.65, 0)))
        body.addChildNode(Self.part(SCNCapsule(capRadius: 0.13, height: 0.8), shell, at: .init(-0.68, -0.6, 0)))
        arm.position = .init(0.62, -0.3, 0)
        arm.addChildNode(Self.part(SCNCapsule(capRadius: 0.13, height: 0.8), shell, at: .init(0.06, -0.3, 0)))
        body.addChildNode(arm)
        scene.rootNode.addChildNode(body)
        scene.background.contents = UIColor.black

        let camera = SCNNode()
        camera.camera = SCNCamera()
        camera.position = .init(0, 0.1, 4.6)
        scene.rootNode.addChildNode(camera)
        Self.light(.ambient, 450, in: scene)
        Self.light(.directional, 900, in: scene).eulerAngles = .init(-0.6, 0.5, 0)
    }

    func act(_ mood: AgentModel.Mood) {
        [head, mouth, arm].forEach { $0.removeAllActions() }
        mouth.scale = .init(1, 1, 1)
        arm.eulerAngles.z = 0
        let nod = SCNAction.sequence([.rotateTo(x: 0.06, y: 0.12, z: 0, duration: 1.6), .rotateTo(x: -0.04, y: -0.12, z: 0, duration: 1.6)])
        head.runAction(.repeatForever(nod))
        switch mood {
        case .resting:
            break
        case .talking:
            mouth.runAction(.repeatForever(.sequence([.scale(to: 0.45, duration: 0.12), .scale(to: 1, duration: 0.14)])))
        case .happy:
            let wave = SCNAction.sequence([.rotateTo(x: 0, y: 0, z: 2.7, duration: 0.25), .rotateTo(x: 0, y: 0, z: 2.1, duration: 0.25)])
            arm.runAction(.repeat(wave, count: 6))
        }
    }

    private static func material(_ color: UIColor) -> SCNMaterial {
        let material = SCNMaterial()
        material.diffuse.contents = color
        material.lightingModel = .blinn
        return material
    }

    private static func part(_ shape: SCNGeometry, _ material: SCNMaterial, at position: SCNVector3 = .init(0, 0, 0)) -> SCNNode {
        shape.materials = [material]
        let node = SCNNode(geometry: shape)
        node.position = position
        return node
    }

    @discardableResult
    private static func light(_ type: SCNLight.LightType, _ intensity: CGFloat, in scene: SCNScene) -> SCNNode {
        let node = SCNNode()
        node.light = SCNLight()
        node.light?.type = type
        node.light?.intensity = intensity
        scene.rootNode.addChildNode(node)
        return node
    }
}
