{#- Small cross-database helpers so the same models run on SQL Server (local) and Snowflake (prod). -#}

{% macro as_of_date() -%}
    cast({{ dbt.current_timestamp() }} as date)
{%- endmacro %}

{% macro is_true(column) -%}
    {%- if target.type == 'sqlserver' -%} ({{ column }} = 1) {%- else -%} ({{ column }}) {%- endif -%}
{%- endmacro %}

{% macro bool_literal(value) -%}
    {%- if target.type == 'sqlserver' -%} cast({{ 1 if value else 0 }} as bit) {%- else -%} {{ 'true' if value else 'false' }} {%- endif -%}
{%- endmacro %}

{% macro bool_expr(condition) -%}
    {%- if target.type == 'sqlserver' -%} cast(case when {{ condition }} then 1 else 0 end as bit) {%- else -%} ({{ condition }}) {%- endif -%}
{%- endmacro %}

{% macro day_of_week_iso(column) -%}
    {%- if target.type == 'sqlserver' -%} (((datepart(weekday, {{ column }}) + @@datefirst - 2) % 7) + 1)
    {%- else -%} dayofweekiso({{ column }}) {%- endif -%}
{%- endmacro %}

{% macro ratio(numerator, denominator) -%}
    cast({{ numerator }} as decimal(18, 6)) / nullif(cast({{ denominator }} as decimal(18, 6)), 0)
{%- endmacro %}
