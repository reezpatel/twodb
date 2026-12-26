//! Keychain-backed TwoDB secrets, using only macOS Security.framework.
use std::ffi::{CString, c_char, c_void};
use twodb_client::Secrets;
use twodb_contract::{Error, Result};

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SecItemCopyMatching(query: *const c_void, result: *mut *const c_void) -> i32;
    fn SecItemAdd(attributes: *const c_void, result: *mut c_void) -> i32;
    fn SecItemUpdate(query: *const c_void, attributes: *const c_void) -> i32;
    fn SecItemDelete(query: *const c_void) -> i32;
    fn CFRelease(value: *const c_void);
    fn CFStringCreateWithCString(alloc: *const c_void, text: *const c_char, encoding: u32) -> *const c_void;
    fn CFDataCreate(alloc: *const c_void, bytes: *const u8, length: isize) -> *const c_void;
    fn CFDataGetBytePtr(data: *const c_void) -> *const u8;
    fn CFDataGetLength(data: *const c_void) -> isize;
    fn CFDictionaryCreateMutable(
        alloc: *const c_void,
        capacity: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> *mut c_void;
    fn CFDictionarySetValue(dict: *mut c_void, key: *const c_void, value: *const c_void);
    static kCFAllocatorDefault: *const c_void;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
    static kSecClass: *const c_void;
    static kSecClassGenericPassword: *const c_void;
    static kSecAttrService: *const c_void;
    static kSecAttrAccount: *const c_void;
    static kSecValueData: *const c_void;
    static kSecReturnData: *const c_void;
    static kCFBooleanTrue: *const c_void;
}
struct CF(*const c_void);
impl CF {
    fn string(text: &str) -> Result<Self> {
        let text = CString::new(text).map_err(Error::internal)?;
        let value = unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), 0x08000100) };
        if value.is_null() { Err(keychain("Could not create a Keychain string.")) } else { Ok(Self(value)) }
    }
}
impl Drop for CF {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) }
        }
    }
}
fn keychain(message: impl Into<String>) -> Error {
    Error::new("secrets.unavailable", message.into())
}
fn status(code: i32, missing_ok: bool) -> Result<bool> {
    match code {
        0 => Ok(true),
        -25300 if missing_ok => Ok(false),
        -25299 => Ok(false),
        _ => Err(keychain(format!("macOS Keychain operation failed with OSStatus {code}."))),
    }
}

pub struct MacSecrets {
    service: String,
}
impl MacSecrets {
    pub fn new(_folder: std::path::PathBuf, service: impl Into<String>) -> Self {
        Self { service: service.into() }
    }
    fn query(&self, name: &str, value: Option<&str>) -> Result<(CF, CF, CF, CF, Option<CF>)> {
        let class = CF(kSecClassGenericPassword);
        let service = CF::string(&self.service)?;
        let account = CF::string(name)?;
        let key = CF(kSecClass);
        let data = match value {
            Some(v) => Some(CF(unsafe { CFDataCreate(std::ptr::null(), v.as_ptr(), v.len() as isize) })),
            None => None,
        };
        Ok((class, service, account, key, data))
    }
}
impl Secrets for MacSecrets {
    fn get(&self, name: &str) -> Result<Option<String>> {
        let (_class, service, account, key, _) = self.query(name, None)?;
        let query =
            unsafe { CFDictionaryCreateMutable(std::ptr::null(), 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) };
        let query = CF(query);
        unsafe {
            CFDictionarySetValue(query.0, key.0, _class.0);
            CFDictionarySetValue(query.0, kSecAttrService, service.0);
            CFDictionarySetValue(query.0, kSecAttrAccount, account.0);
            CFDictionarySetValue(query.0, kSecReturnData, kCFBooleanTrue);
        }
        let mut result = std::ptr::null();
        let code = unsafe { SecItemCopyMatching(query.0, &mut result) };
        if code == -25300 {
            return Ok(None);
        }
        if code != 0 {
            return Err(keychain(format!("Could not read a Keychain value (OSStatus {code}).")));
        }
        let result = CF(result);
        let bytes = unsafe { std::slice::from_raw_parts(CFDataGetBytePtr(result.0), CFDataGetLength(result.0) as usize) };
        String::from_utf8(bytes.to_vec()).map(Some).map_err(Error::internal)
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        let (_class, service, account, key, data) = self.query(name, Some(value))?;
        let query =
            unsafe { CFDictionaryCreateMutable(std::ptr::null(), 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) };
        let query = CF(query);
        unsafe {
            CFDictionarySetValue(query.0, key.0, _class.0);
            CFDictionarySetValue(query.0, kSecAttrService, service.0);
            CFDictionarySetValue(query.0, kSecAttrAccount, account.0);
        }
        let attributes =
            unsafe { CFDictionaryCreateMutable(std::ptr::null(), 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) };
        let attributes = CF(attributes);
        unsafe {
            CFDictionarySetValue(attributes.0, kSecValueData, data.as_ref().unwrap().0);
        }
        let update = unsafe { SecItemUpdate(query.0, attributes.0) };
        if update == -25300 {
            unsafe {
                CFDictionarySetValue(query.0, kSecValueData, data.as_ref().unwrap().0);
            }
            status(unsafe { SecItemAdd(query.0, std::ptr::null_mut()) }, false)?;
        } else {
            status(update, false)?;
        }
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<()> {
        let (_class, service, account, key, _) = self.query(name, None)?;
        let query =
            unsafe { CFDictionaryCreateMutable(std::ptr::null(), 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) };
        let query = CF(query);
        unsafe {
            CFDictionarySetValue(query.0, key.0, _class.0);
            CFDictionarySetValue(query.0, kSecAttrService, service.0);
            CFDictionarySetValue(query.0, kSecAttrAccount, account.0);
        }
        status(unsafe { SecItemDelete(query.0) }, true)?;
        Ok(())
    }
}
