import UIKit
import Capacitor
import CoreLocation

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Handlebar vibration counts as a shake: no "Undo Typing" alert while riding
        application.applicationSupportsShakeToEdit = false
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

/// Keeps the screen on while riding; called from src/main.js.
@objc(ScreenAwakePlugin)
class ScreenAwakePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ScreenAwakePlugin"
    let jsName = "ScreenAwake"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise)
    ]

    @objc func set(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }
}

/// Continuous GPS for src/main.js. The stock Geolocation plugin ends its stream for
/// good at the first lost signal; this one keeps going until told to stop.
@objc(RideLocationPlugin)
class RideLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    let identifier = "RideLocationPlugin"
    let jsName = "RideLocation"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private var manager: CLLocationManager?

    @objc func start(_ call: CAPPluginCall) {
        // Core Location reports to the thread that made the manager
        DispatchQueue.main.async {
            if self.manager == nil {
                let m = CLLocationManager()
                m.delegate = self
                m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
                m.distanceFilter = kCLDistanceFilterNone
                m.activityType = .automotiveNavigation
                m.pausesLocationUpdatesAutomatically = false
                self.manager = m
            }
            self.manager?.stopUpdatingLocation()
            self.manager?.startUpdatingLocation()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.manager?.stopUpdatingLocation()
            call.resolve()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        for l in locations where l.horizontalAccuracy >= 0 && l.timestamp.timeIntervalSinceNow > -10 {
            var coords: [String: Any] = [
                "latitude": l.coordinate.latitude,
                "longitude": l.coordinate.longitude,
                "accuracy": l.horizontalAccuracy
            ]
            if l.verticalAccuracy > 0 { coords["altitude"] = l.altitude }
            // Right after the signal returns the speed is a guess: leave it out
            if l.speed >= 0 && l.speedAccuracy >= 0 && l.speedAccuracy <= 4 { coords["speed"] = l.speed }
            notifyListeners("fix", data: [
                "timestamp": l.timestamp.timeIntervalSince1970 * 1000,
                "coords": coords
            ])
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // "Location unknown" only means no signal yet; Core Location keeps trying
        if (error as? CLError)?.code == .denied { notifyListeners("denied", data: [:]) }
    }
}

/// Opens the share sheet, where the rider picks Save Image or another app.
@objc(FileSaverPlugin)
class FileSaverPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "FileSaverPlugin"
    let jsName = "FileSaver"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
    ]

    @objc func save(_ call: CAPPluginCall) {
        guard let text = call.getString("data"), let bytes = Data(base64Encoded: text) else {
            call.reject("No data")
            return
        }
        // Only a plain file name, never a path
        let name = ((call.getString("name") ?? "evband") as NSString).lastPathComponent
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try bytes.write(to: url)
        } catch {
            call.reject("Could not save the file")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else {
                call.reject("No screen")
                return
            }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            // iPad shows it as a bubble that must point somewhere
            sheet.popoverPresentationController?.sourceView = host.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.maxY - 80, width: 1, height: 1)
            host.present(sheet, animated: true)
            call.resolve(["place": "share"])
        }
    }
}

@objc(EVBridgeViewController)
class EVBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ScreenAwakePlugin())
        bridge?.registerPluginInstance(RideLocationPlugin())
        bridge?.registerPluginInstance(FileSaverPlugin())
    }
}
