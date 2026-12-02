require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "NitroWalkRouter"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://aniseekr.moe"
  s.license      = package["license"]
  s.authors      = "Aniseekr"

  s.platforms    = { :ios => '16.4' } # valhalla-mobile's minimum
  s.source       = { :path => "." }

  s.source_files = [
    # Implementation (Swift)
    "ios/**/*.{swift}",
    # Autolinking/Registration (Objective-C++)
    "ios/**/*.{m,mm}",
    # Implementation (C++ objects)
    "cpp/**/*.{hpp,cpp}",
  ]

  load 'nitrogen/generated/ios/NitroWalkRouter+autolinking.rb'
  add_nitrogen_files(s)

  # On-device Valhalla routing; only shipped as a Swift package.
  spm_dependency(s,
    url: 'https://github.com/Rallista/valhalla-mobile.git',
    requirement: { kind: 'exactVersion', version: '0.6.6' },
    products: ['Valhalla']
  )

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
