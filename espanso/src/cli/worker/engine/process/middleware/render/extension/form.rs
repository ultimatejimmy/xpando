/*
 * This file is part of espanso.
 *
 * Copyright (C) 2019-2021 Federico Terzi
 *
 * espanso is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * espanso is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with espanso.  If not, see <https://www.gnu.org/licenses/>.
 */

use std::collections::HashMap;

use espanso_render::{
    extension::form::{FormProvider, FormProviderResult},
    Params, Value,
};
use log::error;

use crate::gui::{FormField, FormPreview, FormUI};

pub struct FormProviderAdapter<'a> {
    form_ui: &'a dyn FormUI,
}

impl<'a> FormProviderAdapter<'a> {
    pub fn new(form_ui: &'a dyn FormUI) -> Self {
        Self { form_ui }
    }
}

impl FormProvider for FormProviderAdapter<'_> {
    fn show(&self, layout: &str, fields: &Params, options: &Params) -> FormProviderResult {
        let fields = convert_fields(fields);
        let preview = match (options.get("xpando_preview"), options.get("xpando_name")) {
            (Some(Value::String(body)), Some(Value::String(name))) => Some(FormPreview {
                body: body.clone(),
                name: name.clone(),
            }),
            _ => None,
        };
        match self.form_ui.show(layout, &fields, preview.as_ref()) {
            Ok(Some(results)) => FormProviderResult::Success(results),
            Ok(None) => FormProviderResult::Aborted,
            Err(err) => FormProviderResult::Error(err),
        }
    }
}

fn convert_fields(fields: &Params) -> HashMap<String, FormField> {
    let mut out = HashMap::new();
    for (name, field) in fields {
        let mut form_field = None;

        if let Value::Object(params) = field {
            form_field = match params.get("type") {
                Some(Value::String(field_type)) if field_type == "choice" => {
                    Some(FormField::Choice {
                        default: params
                            .get("default")
                            .and_then(|val| val.as_string())
                            .cloned(),
                        values: params
                            .get("values")
                            .and_then(|v| extract_values(v, params.get("trim_string_values")))
                            .unwrap_or_default(),
                        extra: extra_settings(
                            params,
                            &["type", "default", "values", "trim_string_values"],
                        ),
                    })
                }
                Some(Value::String(field_type)) if field_type == "list" => Some(FormField::List {
                    default: params
                        .get("default")
                        .and_then(|val| val.as_string())
                        .cloned(),
                    values: params
                        .get("values")
                        .and_then(|v| extract_values(v, params.get("trim_string_values")))
                        .unwrap_or_default(),
                    separator: params
                        .get("separator")
                        .and_then(|val| val.as_string())
                        .cloned()
                        .unwrap_or(", ".to_string()),
                }),
                // By default, it's considered type 'text'
                _ => Some(FormField::Text {
                    default: params
                        .get("default")
                        .and_then(|val| val.as_string())
                        .cloned(),
                    multiline: params
                        .get("multiline")
                        .and_then(|val| val.as_bool())
                        .copied()
                        .unwrap_or(false),
                    extra: extra_settings(params, &["type", "default", "multiline"]),
                }),
            }
        }

        if let Some(form_field) = form_field {
            out.insert(name.clone(), form_field);
        } else {
            error!("malformed form field format for '{name}'");
        }
    }
    out
}

/// xpando: the settings of a question the engine does not know itself (text and true/false only).
fn extra_settings(params: &Params, known: &[&str]) -> HashMap<String, String> {
    params
        .iter()
        .filter(|(key, _)| !known.contains(&key.as_str()))
        .filter_map(|(key, value)| match value {
            Value::String(s) => Some((key.clone(), s.clone())),
            Value::Bool(b) => Some((key.clone(), b.to_string())),
            _ => None,
        })
        .collect()
}

fn extract_values(value: &Value, trim_string_values: Option<&Value>) -> Option<Vec<String>> {
    let trim_string_values = *trim_string_values
        .and_then(|v| v.as_bool())
        .unwrap_or(&true);

    match value {
        Value::Array(values) => Some(
            values
                .iter()
                .filter_map(|choice| choice.as_string())
                .cloned()
                .collect(),
        ),
        Value::String(values) => Some(
            values
                .lines()
                .filter_map(|line| {
                    if trim_string_values {
                        let trimmed_line = line.trim();
                        if trimmed_line.is_empty() {
                            None
                        } else {
                            Some(trimmed_line)
                        }
                    } else {
                        Some(line)
                    }
                })
                .map(String::from)
                .collect(),
        ),
        _ => None,
    }
}
