require 'json'
package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name             = 'MxgiAppKit'
  s.version          = package['version']
  s.summary          = 'Tells how this copy of the app was installed (TestFlight, App Store, other)'
  s.license          = package['license']
  s.author           = package['author']
  s.homepage         = 'https://github.com/MaxGierlachowski/app-kit'
  s.platforms        = { :ios => '16.4', :tvos => '16.4' }
  s.swift_version    = '5.9'
  s.source           = { git: 'https://github.com/MaxGierlachowski/app-kit.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.frameworks = 'StoreKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
