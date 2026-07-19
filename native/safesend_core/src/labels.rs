use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, PartialOrd, Ord)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PiiLabel {
    Ssn,
    CreditCard,
    IpAddress,
    GivenName,
    Surname,
    Email,
    Phone,
    Url,
    TaxId,
    BankAccount,
    RoutingNumber,
    GovernmentId,
    Passport,
    DriversLicense,
    BuildingNumber,
    StreetName,
    SecondaryAddress,
    City,
    State,
    ZipCode,
}

impl PiiLabel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ssn => "SSN",
            Self::CreditCard => "CREDIT_CARD",
            Self::IpAddress => "IP_ADDRESS",
            Self::GivenName => "GIVEN_NAME",
            Self::Surname => "SURNAME",
            Self::Email => "EMAIL",
            Self::Phone => "PHONE",
            Self::Url => "URL",
            Self::TaxId => "TAX_ID",
            Self::BankAccount => "BANK_ACCOUNT",
            Self::RoutingNumber => "ROUTING_NUMBER",
            Self::GovernmentId => "GOVERNMENT_ID",
            Self::Passport => "PASSPORT",
            Self::DriversLicense => "DRIVERS_LICENSE",
            Self::BuildingNumber => "BUILDING_NUMBER",
            Self::StreetName => "STREET_NAME",
            Self::SecondaryAddress => "SECONDARY_ADDRESS",
            Self::City => "CITY",
            Self::State => "STATE",
            Self::ZipCode => "ZIP_CODE",
        }
    }
}

impl fmt::Display for PiiLabel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for PiiLabel {
    type Err = ();

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.to_ascii_uppercase().as_str() {
            "SSN" => Ok(Self::Ssn),
            "CREDIT_CARD" => Ok(Self::CreditCard),
            "IP_ADDRESS" => Ok(Self::IpAddress),
            "GIVEN_NAME" | "GIVENNAME" => Ok(Self::GivenName),
            "SURNAME" | "LASTNAME" => Ok(Self::Surname),
            "EMAIL" => Ok(Self::Email),
            "PHONE" => Ok(Self::Phone),
            "URL" => Ok(Self::Url),
            "TAX_ID" => Ok(Self::TaxId),
            "BANK_ACCOUNT" => Ok(Self::BankAccount),
            "ROUTING_NUMBER" => Ok(Self::RoutingNumber),
            "GOVERNMENT_ID" => Ok(Self::GovernmentId),
            "PASSPORT" => Ok(Self::Passport),
            "DRIVERS_LICENSE" => Ok(Self::DriversLicense),
            "BUILDING_NUMBER" => Ok(Self::BuildingNumber),
            "STREET_NAME" => Ok(Self::StreetName),
            "SECONDARY_ADDRESS" | "SECADDRESS" => Ok(Self::SecondaryAddress),
            "CITY" => Ok(Self::City),
            "STATE" => Ok(Self::State),
            "ZIP_CODE" => Ok(Self::ZipCode),
            _ => Err(()),
        }
    }
}

pub const ALL_LABELS: &[PiiLabel] = &[
    PiiLabel::Ssn,
    PiiLabel::CreditCard,
    PiiLabel::IpAddress,
    PiiLabel::GivenName,
    PiiLabel::Surname,
    PiiLabel::Email,
    PiiLabel::Phone,
    PiiLabel::Url,
    PiiLabel::TaxId,
    PiiLabel::BankAccount,
    PiiLabel::RoutingNumber,
    PiiLabel::GovernmentId,
    PiiLabel::Passport,
    PiiLabel::DriversLicense,
    PiiLabel::BuildingNumber,
    PiiLabel::StreetName,
    PiiLabel::SecondaryAddress,
    PiiLabel::City,
    PiiLabel::State,
    PiiLabel::ZipCode,
];

pub const DEFAULT_KEEP_LABELS: &[PiiLabel] = &[PiiLabel::City, PiiLabel::State, PiiLabel::ZipCode];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpanSource {
    Heuristic,
    Ner,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
    pub label: PiiLabel,
    pub score: f32,
    pub source: SpanSource,
    pub text: String,
}
